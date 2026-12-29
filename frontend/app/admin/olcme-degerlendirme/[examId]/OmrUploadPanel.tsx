'use client';

import { useEffect, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { daireSablonApi } from '../../../../components/olcme/daire-dizisi/api';
import type { DaireSablonOzet } from '../../../../components/olcme/daire-dizisi/types';
import { omrApi, type OmrJob, type OmrPage } from '../../../../components/olcme/omr/api';
import { useOlcmePermissions } from '../../../../components/olcme/useOlcmePath';
import { WsSelect } from '../../../../components/olcme/workspace/controls/WsControls';
import { getContextHeaders } from '@/lib/api';
import StageConfirmModal, { type StageConfirmState } from './StageConfirmModal';
import u from './upload.module.css';

const PAGE_STATUS: Record<OmrPage['status'], string> = {
  PENDING: 'Bekliyor',
  PROCESSING: 'İşleniyor',
  REVIEW: 'İnceleme bekliyor',
  READY: 'Onaylandı',
  ERROR: 'Hata',
};

const JOB_STATUS: Record<OmrJob['status'], string> = {
  PENDING: 'Bekliyor',
  PROCESSING: 'İşleniyor',
  REVIEW: 'İnceleme bekliyor',
  CONFIRMED: 'Sonuçlara aktarıldı',
  ERROR: 'Hata',
};

function AuthenticatedImage({ src, alt }: { src: string; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!src) {
      setUrl('');
      return;
    }
    let active = true;
    let objectUrl = '';
    fetch(src, { credentials: 'include', headers: getContextHeaders() })
      .then(response => {
        if (!response.ok) throw new Error('Tarama görseli alınamadı.');
        return response.blob();
      })
      .then(blob => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);
  if (!src) return <div className={u.imgWait}>Sayfa işlenmeyi bekliyor…</div>;
  if (!url) return <div className={u.imgWait}>Görsel yükleniyor…</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} style={{ width: '100%', display: 'block' }} />;
}

function answersText(page: OmrPage) {
  const answers = page.decoded.cevaplar || {};
  const max = Math.max(0, ...Object.keys(answers).map(Number).filter(Number.isFinite));
  return Array.from({ length: max }, (_, index) => answers[String(index + 1)] || ' ').join('');
}

function PageReview({ examId, job, page, canWrite, onSaved }: {
  examId: number;
  job: OmrJob;
  page: OmrPage;
  canWrite: boolean;
  onSaved: (page: OmrPage) => void;
}) {
  const existing = page.review.values || {};
  const [tc, setTc] = useState(String(existing.tc ?? page.decoded.tc ?? ''));
  const [number, setNumber] = useState(String(existing.ogrenci_no ?? page.decoded.ogrenci_no ?? ''));
  const [name, setName] = useState(String(existing.ad_soyad ?? page.decoded.ad_soyad ?? ''));
  const [booklet, setBooklet] = useState(String(existing.kitapcik ?? page.decoded.kitapcik ?? ''));
  const [answers, setAnswers] = useState(() => answersText(page));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const overlay = page.registration.overlay || [];
  const ready = page.status === 'READY';

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const answerMap = Object.fromEntries([...answers].map((value, index) => [String(index + 1), value.trim().toUpperCase()]));
      onSaved(await omrApi.review(examId, job.id, page.id, {
        approved: true,
        values: { tc, ogrenci_no: number, ad_soyad: name, kitapcik: booklet.toUpperCase(), cevaplar: answerMap },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={u.panel}>
      <header className={u.panelHead}>
        <h3>Sayfa {page.sequence} <small>{page.original_filename}</small></h3>
        <span className={ready ? u.pillOk : page.status === 'ERROR' ? u.pillErr : u.pillWait}>
          {PAGE_STATUS[page.status] ?? page.status} · güven %{Math.round(page.confidence * 100)}
        </span>
      </header>
      <div className={u.omrGrid}>
        <div className={u.omrImage}>
          <AuthenticatedImage src={page.image_url} alt={`Tarama sayfa ${page.sequence}`} />
          <svg viewBox={`0 0 ${job.page_width_mm} ${job.page_height_mm}`} preserveAspectRatio="none" className={u.omrOverlay}>
            {overlay.map((cell, index) => (
              <circle
                key={`${cell.alan_id}-${index}`}
                cx={cell.x_mm}
                cy={cell.y_mm}
                r={1.3}
                fill="none"
                stroke={cell.score >= 0.25 ? '#16a34a' : '#f59e0b'}
                strokeWidth={0.28}
              />
            ))}
          </svg>
        </div>
        <div className={u.omrForm}>
          {[...page.critical_warnings, ...page.warnings].map((warning, index) => (
            <p key={`${warning}-${index}`} className={page.critical_warnings.includes(warning) ? u.errText : u.warnLine}>{warning}</p>
          ))}
          <p className={page.match_preview?.student_id ? u.okLine : u.warnLine}>
            {page.match_preview?.student_id
              ? `Eşleşen öğrenci: ${page.match_preview.student_name} · %${Math.round((page.match_preview.score || 0) * 100)}`
              : 'Öğrenci bulunamadı; TC, numara veya adı düzeltin.'}
          </p>
          {page.error_message && <p className={u.errText}>{page.error_message}</p>}
          <div className={u.formRow}>
            <label className={u.fieldLabel}>TC<input value={tc} onChange={e => setTc(e.target.value)} inputMode="numeric" /></label>
            <label className={u.fieldLabel}>Öğrenci no<input value={number} onChange={e => setNumber(e.target.value)} /></label>
            <label className={u.fieldLabel}>Ad soyad<input value={name} onChange={e => setName(e.target.value)} /></label>
            <label className={u.fieldLabel}>Kitapçık<input value={booklet} maxLength={1} onChange={e => setBooklet(e.target.value)} /></label>
          </div>
          <label className={u.fieldLabel}>
            Cevaplar ({answers.length} soru, boş için boşluk)
            <textarea className={u.mono} value={answers} onChange={e => setAnswers(e.target.value)} rows={3} />
          </label>
          {error && <p className={u.errText}>{error}</p>}
          <div>
            <button type="button" className={ready ? u.btnGhost : u.btnPrimary} disabled={busy || page.status === 'ERROR' || !canWrite} onClick={save}>
              {busy ? 'Kaydediliyor…' : ready ? 'Düzeltmeyi yeniden kaydet' : 'Kaydet ve onayla'}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function OmrUploadPanel({ examId, isLocked = false, onConfirmed }: { examId: number; isLocked?: boolean; onConfirmed?: () => void }) {
  const { canWrite } = useOlcmePermissions();
  const blocked = !canWrite || isLocked;
  const [templates, setTemplates] = useState<DaireSablonOzet[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [templateId, setTemplateId] = useState<number | ''>('');
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [job, setJob] = useState<OmrJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmState, setConfirmState] = useState<StageConfirmState | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLoadingTemplates(true);
    daireSablonApi.list().then(rows => {
      const active = rows.filter(row => row.aktif);
      setTemplates(active);
      if (active[0]) setTemplateId(active[0].id);
    }).catch(err => setError(err instanceof Error ? err.message : 'Şablonlar yüklenemedi.'))
      .finally(() => setLoadingTemplates(false));
  }, []);

  const pages = job?.pages ?? [];
  const readyCount = pages.filter(page => page.status === 'READY').length;
  const allReviewed = pages.length > 0 && readyCount === pages.length;

  const uploadAndProcess = async () => {
    if (!templateId || !files.length) return;
    setBusy(true);
    setError('');
    try {
      let current = await omrApi.create(examId, Number(templateId), files);
      setJob(current);
      while (current.processed_pages < current.total_pages) {
        current = await omrApi.process(examId, current.id, 4);
        setJob(current);
        if (current.error_pages) break;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tarama işlenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const runConfirmJob = async () => {
    if (!job) return;
    setBusy(true);
    setError('');
    try {
      setJob(await omrApi.confirm(examId, job.id));
      onConfirmed?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tarama onaylanamadı.');
    } finally {
      setBusy(false);
    }
  };

  const confirmJob = () => {
    if (!job) return;
    setConfirmState({
      title: 'Sonuçlara aktar',
      message: `${pages.length} onaylanmış sayfa sınav sonuçlarına aktarılacak. Devam edilsin mi?`,
      confirmLabel: 'Sonuçlara aktar',
      tone: 'primary',
      onConfirm: runConfirmJob,
    });
  };

  const reset = () => {
    setJob(null);
    setFiles([]);
    setError('');
  };

  return (
    <>
      {error && (
        <div className={u.alertErr} role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Kapat">×</button>
        </div>
      )}

      {!job && (
        <section className={u.panel}>
          <header className={u.panelHead}><h3>Taranmış optik formlar</h3></header>
          <p className={u.help}>PDF’nin her sayfası ya da her JPG/PNG bir öğrenci sayılır. Sonuçlara aktarmadan önce her sayfayı kontrol edip onaylarsınız.</p>

          <div className={u.fieldLabel} style={{ maxWidth: 360, marginBottom: 12 }}>
            <span>Daire dizisi şablonu</span>
            <WsSelect
              ariaLabel="Daire dizisi şablonu"
              value={templateId ? String(templateId) : ''}
              disabled={busy || loadingTemplates || templates.length === 0}
              placeholder={loadingTemplates ? 'Şablonlar yükleniyor…' : templates.length === 0 ? 'Aktif şablon yok' : 'Şablon seçin…'}
              options={templates.map(template => ({ value: String(template.id), label: template.ad }))}
              onChange={v => setTemplateId(v ? Number(v) : '')}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg"
            style={{ display: 'none' }}
            disabled={busy}
            onChange={e => {
              const list = Array.from(e.target.files || []);
              if (list.length) setFiles(list);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            className={dragOver ? u.dropOn : u.drop}
            disabled={busy || blocked}
            title={isLocked ? 'Sınav kilitli — dosya yüklenemez.' : !canWrite ? 'Salt okunur yetki — dosya yüklenemez.' : undefined}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => {
              e.preventDefault();
              setDragOver(false);
              const list = Array.from(e.dataTransfer.files || []).filter(f => /\.(pdf|png|jpe?g)$/i.test(f.name));
              if (list.length) setFiles(list);
            }}
          >
            <Upload size={24} />
            <b>{files.length ? `${files.length} dosya seçildi` : 'PDF veya görsel formları buraya bırakın'}</b>
            <span>veya seçmek için tıklayın (.pdf, .jpg, .png)</span>
          </button>

          {files.length > 0 && (
            <div className={u.omrFileList}>
              {files.slice(0, 6).map((f, i) => (
                <span key={`${f.name}-${i}`} className={u.omrFilePill}>{f.name}</span>
              ))}
              {files.length > 6 && <span className={u.omrFilePill}>+{files.length - 6} dosya daha</span>}
              <button type="button" className={u.omrFileClear} onClick={() => setFiles([])} disabled={busy} aria-label="Dosyaları temizle">
                <X size={13} /> Temizle
              </button>
            </div>
          )}

          <div className={u.panelFoot} style={{ marginTop: 12 }}>
            <span className={u.muted}>{files.length ? `${files.length} dosya yüklemeye hazır` : 'En az bir PDF veya görsel seçin'}</span>
            <button type="button" className={u.btnPrimary} disabled={busy || !templateId || !files.length || blocked} onClick={uploadAndProcess}>
              {busy ? 'İşleniyor…' : 'Yükle ve tara'}
            </button>
          </div>
        </section>
      )}

      {job && (
        <section className={u.bar}>
          <div className={u.summary}>
            <p className={u.count}>
              <b>{readyCount}</b>/{pages.length || job.total_pages} sayfa onaylandı
              <span>{job.sablon_adi} · {JOB_STATUS[job.status] ?? job.status}{busy && job.processed_pages < job.total_pages ? ` · ${job.processed_pages}/${job.total_pages} işlendi` : ''}</span>
            </p>
            <div className={u.meter} aria-hidden>
              <i style={{ width: `${pages.length ? Math.round((readyCount / pages.length) * 100) : 0}%` }} />
            </div>
          </div>
          <div className={u.barActions}>
            {job.status !== 'CONFIRMED' && (
              <button type="button" className={u.btnPrimary} disabled={busy || !allReviewed || blocked} onClick={confirmJob}
                title={allReviewed ? undefined : 'Önce tüm sayfaları onaylayın'}>
                Sonuçlara aktar
              </button>
            )}
            <button type="button" className={u.btnGhost} onClick={reset} disabled={busy}>Yeni tarama</button>
          </div>
        </section>
      )}

      {job?.status === 'CONFIRMED' && (
        <div className={u.alertOk}>
          <span>Tarama sonuçlara aktarıldı. &quot;Optik Dosya (DAT)&quot; sekmesindeki yüklemeler listesinden açabilirsiniz.</span>
        </div>
      )}

      {pages.map(page => (
        <PageReview
          key={page.id}
          examId={examId}
          job={job!}
          page={page}
          canWrite={!blocked}
          onSaved={saved => setJob(current => current ? {
            ...current,
            pages: current.pages?.map(item => item.id === saved.id ? saved : item),
          } : current)}
        />
      ))}
      <StageConfirmModal state={confirmState} busy={busy} onClose={() => setConfirmState(null)} />
    </>
  );
}
