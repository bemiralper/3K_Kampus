'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { fetchSozlesmePdf } from '../services/api';

export default function SozlesmePdfPreview({ id, onClose }: { id: number; onClose: () => void }) {
  const [file, setFile] = useState<{ url: string; filename: string } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const request = new AbortController();
    let url: string | undefined;
    fetchSozlesmePdf(id, request.signal).then((result) => {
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
  }, [id, attempt]);

  return (
    <Modal
      open
      title="Sözleşme PDF önizlemesi"
      onCancel={onClose}
      width={950}
      footer={file && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button href={file.url} target="_blank" rel="noopener noreferrer">Yeni sekmede aç</Button>
          <Button type="primary" href={file.url} download={file.filename} icon={<DownloadOutlined />}>PDF indir</Button>
        </div>
      )}
    >
      <div ref={content} tabIndex={-1}>
        {error ? (
          <Alert type="error" showIcon message={error} action={
            <Button onClick={() => {
              content.current?.focus();
              setError('');
              setAttempt(attempt + 1);
            }}>Tekrar dene</Button>
          } />
        ) : file ? (
          <iframe title="Sözleşme PDF belgesi" src={file.url} className="block h-[min(65dvh,760px)] w-full rounded-xl border border-slate-200" />
        ) : <p className="py-6" role="status">Sözleşme PDF dosyası hazırlanıyor…</p>}
      </div>
    </Modal>
  );
}
