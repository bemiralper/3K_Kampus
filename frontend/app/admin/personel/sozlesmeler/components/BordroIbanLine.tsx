'use client';

import { useId, useRef, useState } from 'react';
import { Button, Input, Modal, QRCode, type InputRef } from 'antd';
import { CopyOutlined, QrcodeOutlined } from '@ant-design/icons';
import { normalizeTrIban, validateTrIbanClient } from './tr-iban';

export function BordroIbanLine({ iban, sahibi, onDialogChange }: {
  iban?: string;
  sahibi?: string;
  onDialogChange?: (open: boolean) => void;
}) {
  const fieldId = useId();
  const ibanField = useRef<InputRef>(null);
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const compact = normalizeTrIban(iban ?? '');

  if (!compact) return null;

  const validationError = validateTrIbanClient(compact);

  function setDialog(open: boolean) {
    setOpen(open);
    onDialogChange?.(open);
  }

  function openDetails() {
    setFeedback('');
    setDialog(true);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(compact);
      setFeedback('IBAN kopyalandı.');
    } catch {
      setFeedback('Otomatik kopyalanamadı. IBAN alanına dokunup numarayı seçerek kopyalayabilirsiniz.');
      setDialog(true);
    }
  }

  return (
    <>
      {validationError ? (
        <span className="text-xs text-amber-800" title={validationError}>Geçersiz IBAN</span>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md !border-0 !bg-sky-50 px-2 text-xs font-medium !text-sky-800 hover:!bg-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700"
          onClick={openDetails}
        >
          <QrcodeOutlined aria-hidden="true" />
          IBAN
        </button>
      )}
      {open && (
        <span onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}>
          <Modal
            open
            centered
            width={420}
            title="Alıcı IBAN’ı"
            onCancel={() => setDialog(false)}
            afterOpenChange={(visible) => { if (visible) ibanField.current?.focus({ preventScroll: true }); }}
            footer={<Button type="primary" icon={<CopyOutlined />} onClick={copy}>IBAN’ı kopyala</Button>}
          >
            {sahibi && <p className="mb-3 text-sm font-medium text-slate-800">{sahibi}</p>}
            <div className="mb-3 flex justify-center rounded-xl bg-slate-50 p-4">
              <QRCode value={compact} type="svg" size={196} bgColor="#ffffff" />
            </div>
            <p className="mb-3 text-sm text-slate-600">
              Başka bir telefonun kamerasıyla QR kodu okutun. Aynı telefondaysanız IBAN’ı kopyalayın.
            </p>
            <label className="mb-1 block text-sm font-medium" htmlFor={fieldId}>IBAN</label>
            <Input ref={ibanField} autoFocus id={fieldId} className="font-mono" value={compact} readOnly onFocus={(event) => event.currentTarget.select()} />
            {feedback && <p className="mt-2 text-sm text-slate-700" role="status">{feedback}</p>}
          </Modal>
        </span>
      )}
    </>
  );
}
