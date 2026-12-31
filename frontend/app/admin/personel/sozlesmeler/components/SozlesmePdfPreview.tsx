'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal } from 'antd';
import { Download, ExternalLink, FileText, Loader2, Printer, X } from 'lucide-react';
import { fetchSozlesmePdf } from '../services/api';
import styles from './sozlesme-pdf-preview.module.css';

export default function SozlesmePdfPreview({
  id,
  onClose,
  title = 'Sözleşme PDF önizlemesi',
  subtitle = 'A4 belge · Vektörel PDF',
  fetcher = fetchSozlesmePdf,
}: {
  id: number;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  fetcher?: (id: number, signal?: AbortSignal) => Promise<{ blob?: Blob | null; filename: string; error?: string }>;
}) {
  const [file, setFile] = useState<{ url: string; filename: string } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const request = new AbortController();
    let url: string | undefined;
    setError('');
    setFile(null);
    fetcher(id, request.signal).then((result) => {
      if (request.signal.aborted) return;
      if (!result.blob) {
        setError(result.error || 'PDF hazırlanamadı.');
        return;
      }
      url = URL.createObjectURL(result.blob);
      setFile({ url, filename: result.filename });
    });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, attempt, fetcher]);

  function handlePrint() {
    if (!file) return;
    try {
      const win = frameRef.current?.contentWindow;
      if (win) {
        win.focus();
        win.print();
        return;
      }
    } catch {
      // Tarayıcı doğrudan iframe yazdırmaya izin vermiyorsa yeni sekmede aç.
    }
    window.open(file.url, '_blank', 'noopener,noreferrer');
  }

  return (
    <Modal
      open
      centered
      closable={false}
      footer={null}
      onCancel={onClose}
      width="min(1020px, calc(100vw - 24px))"
      className={styles.modal}
      title={
        <div className={styles.head}>
          <div className={styles.titleGroup}>
            <span className={styles.badge} aria-hidden="true">
              <FileText size={17} strokeWidth={2} />
            </span>
            <div className={styles.titleMeta}>
              <h2 className={styles.title}>{title}</h2>
              <span className={styles.subtitle}>{subtitle}</span>
            </div>
          </div>

          <div className={styles.actions}>
            {file && (
              <>
                <button type="button" className={styles.btn} onClick={handlePrint}>
                  <Printer size={14} aria-hidden="true" />
                  <span>Yazdır</span>
                </button>
                <a
                  className={styles.btn}
                  href={file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Yeni sekmede aç"
                  aria-label="Yeni sekmede aç"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span className={styles.btnLabelOptional}>Yeni sekme</span>
                </a>
                <a
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  href={file.url}
                  download={file.filename}
                >
                  <Download size={14} aria-hidden="true" />
                  <span>PDF indir</span>
                </a>
              </>
            )}
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              aria-label="Önizlemeyi kapat"
              title="Kapat (Esc)"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      }
    >
      <div ref={content} tabIndex={-1} className={styles.viewport}>
        {error ? (
          <div className={styles.state}>
            <div className={styles.errorCard}>
              <Alert
                type="error"
                showIcon
                message={error}
                action={(
                  <Button
                    onClick={() => {
                      content.current?.focus();
                      setError('');
                      setAttempt(attempt + 1);
                    }}
                  >
                    Tekrar dene
                  </Button>
                )}
              />
            </div>
          </div>
        ) : file ? (
          <iframe
            ref={frameRef}
            title="Sözleşme PDF belgesi"
            src={`${file.url}#toolbar=0&navpanes=0&view=FitH`}
            className={styles.frame}
          />
        ) : (
          <div className={styles.state} role="status">
            <Loader2 size={24} className="animate-spin" style={{ color: '#0061a6' }} aria-hidden="true" />
            <span>PDF belgesi hazırlanıyor…</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
