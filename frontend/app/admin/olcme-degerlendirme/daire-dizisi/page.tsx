'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, HelpCircle, ScanLine } from 'lucide-react';
import DaireDizisiEditor from '../../../../components/olcme/daire-dizisi/DaireDizisiEditor';
import OptikTanimlaYardim from '../../../../components/olcme/daire-dizisi/OptikTanimlaYardim';
import { daireSablonApi, yaziciProfiliApi } from '../../../../components/olcme/daire-dizisi/api';
import type { DaireSablonDetay, DaireSablonOzet, YaziciProfili } from '../../../../components/olcme/daire-dizisi/types';
import s from '../../../../components/olcme/daire-dizisi/daireDizisi.module.css';
import TanimlarTabs from '@/components/olcme/TanimlarTabs';
import TanimlarToast from '@/components/olcme/tanimlar/TanimlarToast';
import { TanimConfirmModal, TanimPromptModal } from '@/components/olcme/tanimlar/TanimlarModal';
import t from '@/components/olcme/tanimlar/tanimlar.module.css';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';

type PendingConfirm =
  | { kind: 'switch'; id: number }
  | { kind: 'delete' }
  | { kind: 'replace' }
  | null;

export default function DaireDizisiPage() {
  const [forms, setForms] = useState<DaireSablonOzet[]>([]);
  const [current, setCurrent] = useState<DaireSablonDetay | null>(null);
  const [ad, setAd] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [profiles, setProfiles] = useState<YaziciProfili[]>([]);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmState, setConfirmState] = useState<PendingConfirm>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const timerRef = useRef<number | null>(null);
  const newFileRef = useRef<HTMLInputElement>(null);
  const replaceFileRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setToast({ msg, type });
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const { leaveDialogProps } = useUnsavedChangesGuard({
    isDirty: dirty,
    title: 'Kaydedilmemiş şablon değişikliği',
    message: 'Optik form şablonunda yaptığınız değişiklikler henüz kaydedilmedi.',
  });

  const loadList = useCallback(async () => {
    const rows = await daireSablonApi.list();
    setForms(rows);
    return rows;
  }, []);

  const loadForm = useCallback(async (id: number) => {
    setError('');
    setCurrent(await daireSablonApi.detail(id));
    setDirty(false);
  }, []);

  const requestOpenForm = useCallback((id: number) => {
    if (current?.id === id) return;
    if (dirty) {
      setConfirmState({ kind: 'switch', id });
      return;
    }
    loadForm(id).catch(err => setError(err instanceof Error ? err.message : 'Şablon açılamadı.'));
  }, [current?.id, dirty, loadForm]);

  useEffect(() => {
    loadList()
      .catch(err => setError(err instanceof Error ? err.message : 'Şablonlar yüklenemedi.'))
      .finally(() => setLoading(false));
    yaziciProfiliApi.list().then(setProfiles).catch(() => setProfiles([]));
  }, [loadList]);

  const createForm = async () => {
    if (!ad.trim() || !file) {
      setError('Şablon adı ve form dosyası gerekli.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const created = await daireSablonApi.create(ad.trim(), file);
      setAd('');
      setFile(null);
      if (newFileRef.current) newFileRef.current.value = '';
      await loadList();
      setCurrent(created);
      setDirty(false);
      showToast(created.uyari || 'Şablon oluşturuldu. Eski formların üzerine yazılmadı.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Şablon kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenameSubmit = async (nextName: string) => {
    if (!current) return;
    if (nextName === current.ad) {
      setRenameOpen(false);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await daireSablonApi.update(current.id, { ad: nextName });
      setCurrent(saved);
      await loadList();
      setRenameOpen(false);
      showToast('Şablon adı güncellendi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ad kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const copyForm = async () => {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const copy = await daireSablonApi.kopyala(current.id);
      await loadList();
      setCurrent(copy);
      setDirty(false);
      showToast('Kopya oluşturuldu. Kaynak şablon duruyor.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kopyalanamadı.');
    } finally {
      setBusy(false);
    }
  };

  const patchCurrent = async (data: { aktif?: boolean; yazici_profili_id?: number | null }) => {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const saved = await daireSablonApi.update(current.id, data);
      setCurrent(saved);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Şablon güncellenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const runConfirmed = async () => {
    if (!confirmState) return;
    if (confirmState.kind === 'switch') {
      const targetId = confirmState.id;
      setConfirmState(null);
      try {
        await loadForm(targetId);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Şablon açılamadı.');
      }
      return;
    }
    if (confirmState.kind === 'delete' && current) {
      setBusy(true);
      setError('');
      try {
        await daireSablonApi.remove(current.id);
        const rows = await loadList();
        setCurrent(null);
        setDirty(false);
        setConfirmState(null);
        if (rows[0]) await loadForm(rows[0].id);
        showToast('Şablon silindi.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Şablon silinemedi.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (confirmState.kind === 'replace' && current && replaceFile) {
      setBusy(true);
      setError('');
      try {
        const saved = await daireSablonApi.replaceSource(current.id, replaceFile, current.sayfa_no);
        setCurrent(saved);
        setReplaceFile(null);
        if (replaceFileRef.current) replaceFileRef.current.value = '';
        setConfirmState(null);
        showToast('Kaynak form yenilendi; alan geometrileri korundu.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Kaynak form yenilenemedi.');
      } finally {
        setBusy(false);
      }
    }
  };

  const confirmMeta = confirmState?.kind === 'switch'
    ? {
        title: 'Başka şablona geç',
        description: 'Kaydedilmemiş değişiklikler var. Başka şablona geçerseniz bu değişiklikler kaybolur.',
        confirmLabel: 'Geçiş yap',
        danger: true,
      }
    : confirmState?.kind === 'delete'
      ? {
          title: 'Şablonu sil',
          description: `“${current?.ad || ''}” kalıcı olarak silinecek.`,
          confirmLabel: 'Sil',
          danger: true,
        }
      : confirmState?.kind === 'replace'
        ? {
            title: 'Kaynak formu yenile',
            description: 'Kaynak form görseli yenilenecek. Tanımlı alan geometrileri korunacaktır.',
            confirmLabel: 'Yenile',
            danger: false,
          }
        : null;

  return (
    <div className={s.page}>
      <TanimlarTabs />
      <TanimlarToast toast={toast} />

      <header className={s.hero}>
        <div className={s.heroMain}>
          <span className={s.heroIcon} aria-hidden="true">
            <ScanLine size={20} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h1 className={s.heroTitle}>Optik Formlar</h1>
            <p className={s.heroSub}>Boş form yükleyin veya FMT ile alanları oluşturun.</p>
          </div>
        </div>
        <div className={s.heroActions}>
          {dirty && <span className={`${t.pill} ${t.pillWarn}`}>Kaydedilmedi</span>}
          <button type="button" className={t.btnGhost} onClick={() => setHelpOpen(true)}>
            <HelpCircle size={14} />
            Yardım
          </button>
        </div>
      </header>

      {helpOpen && <OptikTanimlaYardim onClose={() => setHelpOpen(false)} />}

      {error && (
        <div className={t.bannerError} role="alert" style={{ flexShrink: 0 }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className={s.layout}>
        <aside className={s.card}>
          <h2>Şablonlar</h2>
          {loading ? <p className={s.empty}>Yükleniyor…</p> : null}
          {!loading && forms.length === 0 ? <p className={s.empty}>Henüz daire şablonu yok.</p> : null}
          <div className={s.formList}>
            {forms.map(form => (
              <button
                key={form.id}
                type="button"
                className={`${s.formBtn} ${current?.id === form.id ? s.formOn : ''}`}
                aria-pressed={current?.id === form.id}
                onClick={() => requestOpenForm(form.id)}
              >
                <strong>{form.ad}</strong>
                <span>{form.alan_sayisi} alan · {form.kaynak_tur.toUpperCase()}</span>
              </button>
            ))}
          </div>
          <div className={s.stack}>
            <label>
              Yeni şablon adı
              <input value={ad} onChange={event => setAd(event.target.value)} placeholder="TYT optik" />
            </label>
            <label>
              Form dosyası
              <input
                ref={newFileRef}
                type="file"
                accept="application/pdf,.pdf,image/png,.png,image/jpeg,.jpg,.jpeg"
                onChange={event => setFile(event.target.files?.[0] || null)}
              />
            </label>
            <button type="button" className={s.primary} onClick={() => void createForm()} disabled={busy}>
              {busy ? 'Yükleniyor…' : 'Yükle'}
            </button>
            {current && (
              <>
                <label className={s.check}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={current.aktif}
                    onChange={event => void patchCurrent({ aktif: event.target.checked })}
                  />
                  Şablon aktif
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  <span>Yazıcı profili</span>
                  <AuraSelect
                    size="sm"
                    disabled={busy}
                    value={current.yazici_profili_id ? String(current.yazici_profili_id) : ''}
                    placeholder="Şablon kalibrasyonu"
                    ariaLabel="Yazıcı profili"
                    options={[
                      { value: '', label: 'Şablon kalibrasyonu' },
                      ...profiles
                        .filter(profile => profile.aktif)
                        .map(profile => ({
                          value: String(profile.id),
                          label: `${profile.ad}${profile.varsayilan ? ' (varsayılan)' : ''}`,
                        })),
                    ]}
                    onChange={val => void patchCurrent({ yazici_profili_id: val ? Number(val) : null })}
                  />
                </div>
                <label>
                  Kaynak formu yenile
                  <input
                    ref={replaceFileRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={event => setReplaceFile(event.target.files?.[0] || null)}
                  />
                </label>
                <button
                  type="button"
                  className={s.ghost}
                  onClick={() => setConfirmState({ kind: 'replace' })}
                  disabled={busy || !replaceFile}
                >
                  Geometriyi koruyarak yenile
                </button>
                <div className={s.rowActions}>
                  <button type="button" className={s.ghost} onClick={() => setRenameOpen(true)} disabled={busy}>
                    Ad
                  </button>
                  <button type="button" className={s.ghost} onClick={() => void copyForm()} disabled={busy}>
                    Kopyala
                  </button>
                  <button
                    type="button"
                    className={s.danger}
                    onClick={() => setConfirmState({ kind: 'delete' })}
                    disabled={busy}
                  >
                    Sil
                  </button>
                </div>
              </>
            )}
          </div>
        </aside>
        {current ? (
          <DaireDizisiEditor
            sablon={current}
            onChange={next => {
              setCurrent(next);
              setForms(rows => rows.map(row => (row.id === next.id ? { ...row, ...next } : row)));
            }}
            onToast={msg => showToast(msg, 'success')}
            onError={setError}
            onDirty={setDirty}
          />
        ) : (
          <div className={s.card}>
            <p className={s.note}>
              Bir şablon seçin veya yeni form yükleyin. Daire dizisi, form görüntüsünün üzerinde aynı milimetre düzeninde durur.
            </p>
          </div>
        )}
      </div>

      <TanimConfirmModal
        open={confirmMeta !== null}
        title={confirmMeta?.title || ''}
        description={confirmMeta?.description || ''}
        confirmLabel={confirmMeta?.confirmLabel}
        danger={confirmMeta?.danger}
        loading={busy}
        onConfirm={() => void runConfirmed()}
        onCancel={() => { if (!busy) setConfirmState(null); }}
      />

      <TanimPromptModal
        open={renameOpen}
        title="Şablon adını değiştir"
        label="Şablon adı"
        initialValue={current?.ad || ''}
        placeholder="Örn. TYT optik"
        loading={busy}
        onSubmit={val => void handleRenameSubmit(val)}
        onCancel={() => { if (!busy) setRenameOpen(false); }}
      />

      <UnsavedChangesModal
        {...leaveDialogProps}
        cancelLabel="Düzenlemeye Dön"
        confirmLabel="Kaydetmeden Çık"
      />
    </div>
  );
}
