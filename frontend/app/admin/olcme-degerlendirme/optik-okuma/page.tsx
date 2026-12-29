'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  History,
  Info,
  ScanSearch,
  Trash2,
  Upload,
} from 'lucide-react';
import { daireSablonApi } from '../../../../components/olcme/daire-dizisi/api';
import type { DaireSablonOzet } from '../../../../components/olcme/daire-dizisi/types';
import { getContextHeaders } from '@/lib/api';
import { getMutatingHeaders } from '../../../../components/olcme/api';
import TanimlarTabs from '@/components/olcme/TanimlarTabs';
import TanimlarToast from '@/components/olcme/tanimlar/TanimlarToast';
import { TanimConfirmModal } from '@/components/olcme/tanimlar/TanimlarModal';
import { useOlcmePermissions } from '@/components/olcme/useOlcmePath';
import t from '@/components/olcme/tanimlar/tanimlar.module.css';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import s from './optikOkuma.module.css';

type OverlayCell = {
  alan_id: string;
  ad: string;
  karakter: number;
  etiket: string;
  okuma_x_mm: number;
  okuma_y_mm: number;
  score: number;
  durum: string;
  karakter_durumu: string;
};

type Field = {
  id: string;
  ad: string;
  veri_kaynagi: string;
  value: string;
  confidence: number;
  states: { index: number; value: string; state: string }[];
};

type PageDetail = {
  id: number;
  sequence: number;
  status?: string;
  error_message?: string;
  confidence: number;
  warnings: string[];
  critical_warnings: string[];
  registration: { satir_kaydirma?: number; skor?: number; dropout?: boolean; confidence?: number };
  image_url: string;
  decoded: { alanlar: Record<string, Field>; cevaplar?: Record<string, string>; tc_gecerli?: boolean };
  etkin: Record<string, Field>;
  overlay: OverlayCell[];
  review: { secimler?: Record<string, Record<string, string>> };
  page_width_mm: number;
  page_height_mm: number;
};

type JobSummary = {
  id: number;
  sablon_id?: number;
  sablon_ad: string;
  status: string;
  original_filename?: string;
  total_pages: number;
  processed_pages: number;
  created_at?: string;
  sayfalar?: { id: number; sequence: number; status: string; confidence: number; critical_warnings: string[] }[];
};

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const mutating = method !== 'GET' && method !== 'HEAD';
  const baseHeaders = mutating ? await getMutatingHeaders(options.signal) : getContextHeaders();
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  Object.entries(baseHeaders).forEach(([key, value]) => headers.set(key, value));
  const res = await fetch(url, { credentials: 'include', ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

function etkinDeger(field: Field, secimler: Record<string, string> | undefined) {
  return (field.states || []).map(state => secimler?.[String(state.index)] ?? state.value).join('');
}

function formatDateTr(iso?: string) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export default function OptikOkumaPage() {
  const { canWrite } = useOlcmePermissions();
  const [templates, setTemplates] = useState<DaireSablonOzet[]>([]);
  const [templateId, setTemplateId] = useState<number | ''>('');
  const [file, setFile] = useState<File | null>(null);
  const [history, setHistory] = useState<JobSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [job, setJob] = useState<JobSummary | null>(null);
  const [page, setPage] = useState<PageDetail | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [cellBusy, setCellBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<JobSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [beklenenTc, setBeklenenTc] = useState('');
  const [beklenenCevap, setBeklenenCevap] = useState('');
  const [dogrulama, setDogrulama] = useState<{ uyumlu: boolean; farklar: { alan: string; basilan: string; okunan: string }[] } | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const timerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setToast({ msg, type });
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const rows = await api<JobSummary[]>('/api/coaching/olcme-degerlendirme/optik-okuma/');
      setHistory(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Geçmiş oturumlar yüklenemedi.');
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    daireSablonApi.list()
      .then(rows => {
        const active = rows.filter(row => row.aktif);
        setTemplates(active);
        if (active[0]) setTemplateId(active[0].id);
      })
      .catch(err => setError(err instanceof Error ? err.message : 'Şablonlar yüklenemedi.'));
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (!page?.image_url || page.status === 'ERROR') {
      setImageUrl('');
      return;
    }
    const ctrl = new AbortController();
    let active = true;
    let objectUrl = '';
    setImageUrl('');
    fetch(page.image_url, { credentials: 'include', headers: getContextHeaders(), signal: ctrl.signal })
      .then(res => {
        if (!res.ok) throw new Error(`Görsel alınamadı (HTTP ${res.status})`);
        return res.blob();
      })
      .then(blob => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setImageUrl(objectUrl);
      })
      .catch(err => {
        if (active && !(err instanceof DOMException && err.name === 'AbortError')) {
          setImageUrl('');
          setError(err instanceof Error ? err.message : 'Görsel yüklenemedi.');
        }
      });
    return () => {
      active = false;
      ctrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [page?.image_url, page?.status]);

  const pageReqRef = useRef(0);
  const jobReqRef = useRef(0);

  const openPage = async (id: number) => {
    const seq = ++pageReqRef.current;
    setError('');
    const detail = await api<PageDetail>(`/api/coaching/olcme-degerlendirme/optik-okuma/sayfalar/${id}/`);
    if (seq !== pageReqRef.current) return;
    setPage(detail);
    setDogrulama(null);
  };

  const openJob = async (id: number) => {
    const seq = ++jobReqRef.current;
    setError('');
    setPage(null);
    setDogrulama(null);
    try {
      const detail = await api<JobSummary>(`/api/coaching/olcme-degerlendirme/optik-okuma/${id}/`);
      if (seq !== jobReqRef.current) return;
      setJob(detail);
      const first = detail.sayfalar?.find(item => item.status === 'REVIEW') || detail.sayfalar?.[0];
      if (first) await openPage(first.id);
    } catch (err) {
      if (seq === jobReqRef.current) {
        setError(err instanceof Error ? err.message : 'Okuma oturumu açılamadı.');
      }
    }
  };

  const upload = async () => {
    if (!templateId || !file) return;
    setBusy(true);
    setError('');
    setPage(null);
    setDogrulama(null);
    try {
      const body = new FormData();
      body.append('sablon_id', String(templateId));
      body.append('dosya', file);
      let current = await api<JobSummary>('/api/coaching/olcme-degerlendirme/optik-okuma/', { method: 'POST', body });
      setJob(current);
      let guard = 0;
      const maxSteps = Math.max(1, (current.total_pages || 1) + 2);
      while (current.processed_pages < current.total_pages && guard < maxSteps) {
        const prevProcessed = current.processed_pages;
        current = await api<JobSummary>(`/api/coaching/olcme-degerlendirme/optik-okuma/${current.id}/isle/`, {
          method: 'POST',
          body: JSON.stringify({ batch_size: 1 }),
        });
        setJob(current);
        guard += 1;
        if (current.processed_pages <= prevProcessed) break;
      }
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      showToast(`${current.total_pages} sayfa okundu.`);
      void loadHistory();
      const first = current.sayfalar?.find(item => item.status === 'REVIEW') || current.sayfalar?.[0];
      if (first) await openPage(first.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tarama okunamadı.');
    } finally {
      setBusy(false);
    }
  };

  const clickCell = async (cell: OverlayCell) => {
    if (!page || cellBusy) return;
    setCellBusy(true);
    try {
      const secimler = { ...(page.review.secimler || {}) };
      const grup = { ...(secimler[cell.alan_id] || {}) };
      grup[String(cell.karakter)] = cell.etiket;
      secimler[cell.alan_id] = grup;
      const next = await api<PageDetail>(`/api/coaching/olcme-degerlendirme/optik-okuma/sayfalar/${page.id}/incele/`, {
        method: 'PATCH',
        body: JSON.stringify({ secimler }),
      });
      setPage(next);
    } finally {
      setCellBusy(false);
    }
  };

  const confirmDeleteJob = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await api(`/api/coaching/olcme-degerlendirme/optik-okuma/${deleteTarget.id}/`, { method: 'DELETE' });
      setHistory(prev => prev.filter(item => item.id !== deleteTarget.id));
      if (job?.id === deleteTarget.id) {
        setJob(null);
        setPage(null);
        setDogrulama(null);
      }
      setDeleteTarget(null);
      showToast('Okuma oturumu silindi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Oturum silinemedi.');
    } finally {
      setDeleting(false);
    }
  };

  const verify = async () => {
    if (!page) return;
    setVerifying(true);
    setError('');
    try {
      setDogrulama(await api(`/api/coaching/olcme-degerlendirme/optik-okuma/sayfalar/${page.id}/dogrula/`, {
        method: 'POST',
        body: JSON.stringify({ beklenen: { tc: beklenenTc, cevaplar: beklenenCevap } }),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Doğrulama yapılamadı.');
    } finally {
      setVerifying(false);
    }
  };

  const fields = page ? Object.values(page.etkin) : [];

  return (
    <div className={t.page}>
      <TanimlarTabs />
      <TanimlarToast toast={toast} />

      <header className={t.hero}>
        <div className={t.heroTop}>
          <div className={t.heroMain}>
            <span className={t.heroIcon} aria-hidden="true">
              <ScanSearch size={22} />
            </span>
            <div>
              <h1 className={t.heroTitle}>Optik Okuma</h1>
              <p className={t.heroSub}>Test amaçlı okuma; sonuç sınava yazılmaz.</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {!canWrite && <span className={t.pill}>Salt okunur</span>}
            <span className={t.pill}>{templates.length} aktif şablon</span>
          </div>
        </div>
      </header>

      <div className={t.bannerInfo}>
        <Info size={16} />
        <div>
          <strong>Tarama:</strong> 300 DPI · gri tonlama · otomatik kırpma kapalı.
        </div>
      </div>

      {error && (
        <div className={t.bannerError} role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <section className={t.card}>
        <div className={t.cardHead}>
          <h2 className={t.cardTitle}>Yeni tarama oku</h2>
        </div>
        <div className={t.cardBody}>
          <div className={s.uploadGrid}>
            <div className={t.field}>
              <label htmlFor="optik-sablon-select">Şablon</label>
              <AuraSelect
                id="optik-sablon-select"
                size="sm"
                value={templateId ? String(templateId) : ''}
                placeholder="Şablon seçin"
                options={templates.map(item => ({ value: String(item.id), label: item.ad }))}
                onChange={val => setTemplateId(val ? Number(val) : '')}
              />
            </div>
            <label htmlFor="optik-okuma-file" className={t.field}>
              <span>PDF, PNG veya JPG</span>
              <input
                id="optik-okuma-file"
                aria-label="Optik tarama dosyası seç"
                ref={fileRef}
                className={s.fileInput}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                disabled={!canWrite || busy}
                onChange={event => setFile(event.target.files?.[0] || null)}
              />
            </label>
            <div>
              <button
                type="button"
                className={t.btnPrimary}
                disabled={!canWrite || busy || !file || !templateId}
                onClick={() => void upload()}
              >
                <Upload size={14} />
                {busy
                  ? job && job.total_pages > 0
                    ? `Okunuyor (${job.processed_pages}/${job.total_pages})…`
                    : 'Okunuyor…'
                  : 'Oku'}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className={t.card}>
        <div className={t.cardHead}>
          <h2 className={t.cardTitle} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <History size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
            <span>Son okuma oturumları</span>
          </h2>
          <span className={t.pill}>{historyLoading ? '—' : `${history.length} kayıt`}</span>
        </div>
        <div className={t.cardBody}>
          {historyLoading ? (
            <div className={t.stateBox}>Geçmiş yükleniyor…</div>
          ) : history.length === 0 ? (
            <div className={t.stateBox}>Henüz okuma oturumu yok.</div>
          ) : (
            <div className={s.jobsList}>
              {history.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`${s.jobBtn}${job?.id === item.id ? ` ${s.jobBtnOn}` : ''}`}
                  aria-pressed={job?.id === item.id}
                  onClick={() => void openJob(item.id)}
                >
                  <span className={s.jobTitle}>
                    {item.original_filename || `Oturum #${item.id}`}
                  </span>
                  <span className={s.jobMeta}>
                    <span>{item.sablon_ad}</span>
                    <span>· {item.processed_pages}/{item.total_pages} sayfa</span>
                    {item.created_at && <span>· {formatDateTr(item.created_at)}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {job && (
        <section className={t.card}>
          <div className={t.cardHead}>
            <div>
              <h2 className={t.cardTitle}>{job.original_filename || `Oturum #${job.id}`}</h2>
              <p className={t.cardSub}>{job.sablon_ad} · {job.processed_pages}/{job.total_pages} sayfa işlendi</p>
            </div>
            <button
              type="button"
              className={t.btnDanger}
              disabled={!canWrite || busy || deleting}
              onClick={() => setDeleteTarget(job)}
            >
              <Trash2 size={13} />
              Oturumu sil
            </button>
          </div>
          <div className={t.cardBody}>
            <div className={s.pagesStrip} role="group" aria-label="Okunan sayfalar">
              {(job.sayfalar || []).map(item => {
                const warn = (item.critical_warnings?.length ?? 0) > 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={page?.id === item.id}
                    className={`${s.pagePill}${page?.id === item.id ? ` ${s.pagePillOn}` : ''}`}
                    onClick={() => openPage(item.id).catch(err => setError(err instanceof Error ? err.message : 'Sayfa açılamadı.'))}
                  >
                    Sayfa {item.sequence} · %{Math.round((item.confidence || 0) * 100)}
                    {warn && <span className={`${t.pill} ${t.pillWarn}`}>İncele</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {page && (
        <section className={t.card}>
          <div className={t.cardHead}>
            <div>
              <h2 className={t.cardTitle}>Sayfa {page.sequence} incelemesi</h2>
              <p className={t.cardSub}>
                Güven %{Math.round(page.confidence * 100)} · satır kaydırma {page.registration.satir_kaydirma ?? 0} · skor {page.registration.skor ?? 0}
              </p>
            </div>
            <span className={`${t.pill}${page.registration.dropout ? ` ${t.pillGood}` : ''}`}>
              {page.registration.dropout ? 'Basılı halka düşürüldü' : 'Boş form farkı uygulanmadı'}
            </span>
          </div>
          <div className={t.cardBody}>
            <div className={s.reviewGrid}>
              <div className={s.sheetWrap}>
                {imageUrl ? (
                  <>
                    <img src={imageUrl} alt={`Sayfa ${page.sequence}`} className={s.sheetImg} />
                    <svg
                      viewBox={`0 0 ${page.page_width_mm} ${page.page_height_mm}`}
                      preserveAspectRatio="none"
                      className={s.sheetOverlay}
                    >
                      {page.overlay.map((cell, index) => {
                        const incele = cell.karakter_durumu === 'multiple' || cell.karakter_durumu === 'ambiguous';
                        const override = page.review.secimler?.[cell.alan_id]?.[String(cell.karakter)];
                        const selected = override ? override === cell.etiket : cell.durum === 'secili';
                        return (
                          <circle
                            key={`${cell.alan_id}-${index}`}
                            cx={cell.okuma_x_mm}
                            cy={cell.okuma_y_mm}
                            r={1.5}
                            role="button"
                            tabIndex={0}
                            aria-label={`${cell.ad} ${cell.etiket}`}
                            fill={selected ? 'rgba(22,163,74,0.45)' : 'transparent'}
                            stroke={incele ? '#d97706' : selected ? '#166534' : '#0061a6'}
                            strokeWidth={incele ? 0.45 : 0.25}
                            style={{ cursor: 'pointer' }}
                            onClick={() => clickCell(cell).catch(err => setError(err instanceof Error ? err.message : 'Seçim kaydedilemedi.'))}
                            onKeyDown={event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                clickCell(cell).catch(err => setError(err instanceof Error ? err.message : 'Seçim kaydedilemedi.'));
                              }
                            }}
                          >
                            <title>{`${cell.ad} ${cell.etiket} · ${cell.score}`}</title>
                          </circle>
                        );
                      })}
                    </svg>
                  </>
                ) : page.status === 'ERROR' ? (
                  <div className={t.stateBox} role="alert">
                    <AlertCircle size={18} aria-hidden="true" />
                    <span>{page.error_message || 'Bu sayfa okunamadı. Dosya kalitesini ve şablon eşleşmesini kontrol edin.'}</span>
                  </div>
                ) : (
                  <div className={t.stateBox}>Görsel yükleniyor…</div>
                )}
              </div>

              <aside className={s.inspector}>
                {page.decoded.tc_gecerli === false && (
                  <div className={t.bannerError}>
                    <AlertCircle size={15} />
                    <span>T.C. kontrol hanesi tutmuyor.</span>
                  </div>
                )}

                {[...page.critical_warnings, ...page.warnings].map((item, idx) => (
                  <div key={`${idx}-${item}`} className={t.bannerWarn}>
                    <AlertTriangle size={15} />
                    <span>{item}</span>
                  </div>
                ))}

                <div className={s.fieldGrid}>
                  {fields.map(field => (
                    <div key={field.id} className={s.decodedBox}>
                      <div className={s.decodedLabel}>{field.ad}</div>
                      <div className={s.decodedVal}>
                        {etkinDeger(field, page.review.secimler?.[field.id]) || '—'}
                      </div>
                    </div>
                  ))}
                </div>

                <p className={s.hint}>
                  Yanlış dairenin üstüne tıklayarak düzeltebilirsiniz; seçilen işaret yeşile döner. Bu düzeltme sınav sonucuna yazılmaz.
                </p>

                <hr className={s.divider} />

                <label className={t.field}>
                  <span>Basılan T.C.</span>
                  <input
                    className={t.input}
                    value={beklenenTc}
                    onChange={event => setBeklenenTc(event.target.value)}
                    placeholder="Örn. 10000000146"
                  />
                </label>

                <label className={t.field}>
                  <span>Basılan cevap dizisi</span>
                  <input
                    className={t.input}
                    value={beklenenCevap}
                    onChange={event => setBeklenenCevap(event.target.value)}
                    placeholder="Örn. ABCDE…"
                  />
                </label>

                <button
                  type="button"
                  className={t.btnPrimary}
                  disabled={verifying}
                  onClick={() => void verify()}
                >
                  <CheckCircle2 size={14} />
                  {verifying ? 'Karşılaştırılıyor…' : 'Basılanla karşılaştır'}
                </button>

                {dogrulama && (
                  <div className={dogrulama.uyumlu ? t.bannerGood : t.bannerError}>
                    {dogrulama.uyumlu ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                    <span>
                      {dogrulama.uyumlu
                        ? 'Okuma basılan değerle birebir aynı.'
                        : dogrulama.farklar.map(item => `${item.alan}: basılan ${item.basilan}, okunan ${item.okunan}`).join(' · ')}
                    </span>
                  </div>
                )}
              </aside>
            </div>
          </div>
        </section>
      )}
      <TanimConfirmModal
        open={deleteTarget !== null}
        title="Okuma oturumunu sil"
        description={`“${deleteTarget?.original_filename || `#${deleteTarget?.id || ''}`}” test oturumu ve taranmış sayfaları silinecek.`}
        confirmLabel="Sil"
        loading={deleting}
        onConfirm={() => void confirmDeleteJob()}
        onCancel={() => { if (!deleting) setDeleteTarget(null); }}
      />
    </div>
  );
}
