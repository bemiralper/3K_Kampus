'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, ShieldAlert } from 'lucide-react';
import type { BackupJob } from '@/lib/yedekleme-api';

export type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
};

export const KIND_LABELS: Record<string, string> = {
  full: 'Tam yedek',
  database: 'Veritabanı',
  files: 'Dosyalar',
  settings: 'Ayarlar',
  selected: 'Seçili kaynaklar',
};

export const STATUS_LABELS: Record<string, string> = {
  completed: 'Tamamlandı',
  running: 'Çalışıyor',
  pending: 'Bekliyor',
  failed: 'Başarısız',
  cancelled: 'İptal',
};

export const FREQUENCY_LABELS: Record<string, string> = {
  off: 'Kapalı',
  daily: 'Günlük',
  weekly: 'Haftalık',
  monthly: 'Aylık',
};

export const ACTION_LABELS: Record<string, string> = {
  create: 'Yedek oluşturma',
  verify: 'Doğrulama',
  preview: 'Ön izleme',
  analyze: 'Analiz',
  dry_run: 'Ön kontrol (deneme)',
  restore: 'Geri yükleme',
  import: 'İçe aktarma',
  download: 'İndirme',
  delete: 'Silme',
  schedule_update: 'Zamanlama',
  settings_update: 'Ayarlar',
  resource_update: 'Kaynak güncelleme',
  resource_sync: 'Kaynak eşitleme',
  purge: 'Temizlik',
};

export function cls(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

export function formatDate(value?: string | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Onayla',
  danger = false,
  onClose,
}: ConfirmOptions & { onClose: (ok: boolean) => void }) {
  const [mounted, setMounted] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMounted(true);
    return () => {
      prevFocusRef.current?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose(false);
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div className="yedekleme-dialog-backdrop" role="presentation" onClick={() => onClose(false)}>
      <div
        ref={dialogRef}
        className="yedekleme-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="yedekleme-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="yedekleme-dialog-head">
          <div className={cls('yedekleme-dialog-icon', danger && 'is-danger')} aria-hidden="true">
            {danger ? <ShieldAlert size={20} /> : <AlertTriangle size={20} />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="yedekleme-dialog-title">{title}</h3>
            <p>{message}</p>
          </div>
        </div>
        <div className="yedekleme-dialog-actions">
          <button type="button" className="yedekleme-btn" onClick={() => onClose(false)}>
            Vazgeç
          </button>
          <button
            type="button"
            className={cls('yedekleme-btn', danger ? 'yedekleme-btn--danger' : 'yedekleme-btn--primary')}
            onClick={() => onClose(true)}
            autoFocus
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function MetricCard({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: 'default' | 'success' | 'danger' | 'muted';
}) {
  return (
    <article className={cls('yedekleme-metric', `yedekleme-metric--${tone}`)}>
      <span>{label}</span>
      <strong title={value}>{value}</strong>
      {detail && <small title={detail}>{detail}</small>}
    </article>
  );
}

export function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="yedekleme-card">
      <header className="yedekleme-card-header">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
      </header>
      <div className="yedekleme-card-body">{children}</div>
    </section>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'completed'
      ? 'success'
      : status === 'failed'
        ? 'danger'
        : status === 'running'
          ? 'warning'
          : 'neutral';
  return <span className={cls('yedekleme-badge', `yedekleme-badge--${tone}`)}>{STATUS_LABELS[status] || status}</span>;
}

export function KeyValue({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="yedekleme-key-value">
      <span>{label}</span>
      <strong className={mono ? 'yedekleme-mono' : undefined}>{value}</strong>
    </div>
  );
}

export function EmptyState({ text }: { text: string }) {
  return <div className="yedekleme-empty">{text}</div>;
}

export function TableEmpty({ colSpan, text }: { colSpan: number; text: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="yedekleme-table-empty">{text}</td>
    </tr>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const safeValue = Math.max(0, Math.min(100, value));
  return (
    <div className="yedekleme-progress" aria-label={`İlerleme yüzde ${safeValue}`}>
      <div style={{ width: `${safeValue}%` }} />
      <span>{safeValue}%</span>
    </div>
  );
}

export function JobProgress({
  job,
  onCancel,
  busy = false,
}: {
  job: BackupJob;
  onCancel?: (job: BackupJob) => void;
  busy?: boolean;
}) {
  const { owner: _owner, ...publicResult } = job.result || {};
  const visibleResult = Object.keys(publicResult).length > 0 ? publicResult : null;
  const stuckHint =
    job.status === 'running' && job.phase === 'exporting'
      ? 'pg_dump uzun sürebilir; 15 dk hareketsiz kalırsa otomatik iptal edilir veya aşağıdan iptal edin.'
      : null;
  return (
    <div className="yedekleme-stack">
      <div className="yedekleme-title-row">
        <strong>{job.message || 'Yedekleme işi'}</strong>
        <StatusBadge status={job.status} />
      </div>
      <ProgressBar value={job.progress || (job.status === 'completed' ? 100 : 15)} />
      <KeyValue label="Faz" value={job.phase || '-'} />
      <KeyValue label="Başlangıç" value={formatDate(job.started_at)} />
      {stuckHint && <div className="yedekleme-callout">{stuckHint}</div>}
      {job.status === 'running' && onCancel && (
        <button type="button" className="yedekleme-btn yedekleme-btn--danger" onClick={() => onCancel(job)} disabled={busy}>
          {busy ? 'İptal ediliyor…' : 'Bu işi iptal et'}
        </button>
      )}
      {job.error_message && <div className="yedekleme-callout yedekleme-callout--danger">{job.error_message}</div>}
      {visibleResult && <JsonPreview data={visibleResult} />}
    </div>
  );
}

export function JsonPreview({ data }: { data: Record<string, unknown> }) {
  return <pre className="yedekleme-json">{JSON.stringify(data, null, 2)}</pre>;
}

export function PaginationBar({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize && page === 1) return null;
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className="yedekleme-pager">
      <span>
        {start}–{end} / {total} kayıt (Sayfa {page}/{totalPages})
      </span>
      <div className="yedekleme-pager-actions">
        <button type="button" className="yedekleme-btn" disabled={page <= 1} onClick={() => onChange(Math.max(1, page - 1))}>
          <ChevronLeft size={14} />
          <span>Önceki</span>
        </button>
        <button type="button" className="yedekleme-btn" disabled={page >= totalPages} onClick={() => onChange(Math.min(totalPages, page + 1))}>
          <span>Sonraki</span>
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
