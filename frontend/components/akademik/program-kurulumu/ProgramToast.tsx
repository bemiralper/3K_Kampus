'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircleFilled,
  CloseOutlined,
  ExclamationCircleFilled,
  InfoCircleFilled,
  WarningFilled,
} from '@ant-design/icons';

export type ProgramToastTone = 'success' | 'error' | 'warning' | 'info';

export type ProgramToastPayload = {
  tone: ProgramToastTone;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
};

type Props = {
  toast: ProgramToastPayload | null;
  onClose: () => void;
};

function ToastIcon({ tone }: { tone: ProgramToastTone }) {
  if (tone === 'error') return <ExclamationCircleFilled />;
  if (tone === 'warning') return <WarningFilled />;
  if (tone === 'info') return <InfoCircleFilled />;
  return <CheckCircleFilled />;
}

export function ProgramToast({ toast, onClose }: Props) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.onAction
      ? 6500
      : toast.tone === 'error'
        ? 6000
        : toast.tone === 'warning'
          ? 4800
          : 3400;
    const timer = window.setTimeout(onClose, ms);
    return () => window.clearTimeout(timer);
  }, [toast, onClose]);

  if (!mounted || !toast) return null;

  return createPortal(
    <div className="pk-portal pk-toast-anchor" aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}>
      <div
        className={`pk-toast is-${toast.tone}`}
        role={toast.tone === 'error' ? 'alert' : 'status'}
      >
        <span className="pk-toast-icon" aria-hidden>
          <ToastIcon tone={toast.tone} />
        </span>
        <div className="pk-toast-body">
          <strong className="pk-toast-title">{toast.title}</strong>
          {toast.description && <p className="pk-toast-desc">{toast.description}</p>}
        </div>
        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            className="pk-toast-action"
            onClick={() => {
              const fn = toast.onAction;
              onClose();
              fn?.();
            }}
          >
            {toast.actionLabel}
          </button>
        )}
        <button type="button" className="pk-toast-close" aria-label="Bildirimi kapat" onClick={onClose}>
          <CloseOutlined />
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function useProgramToast() {
  const [toast, setToast] = useState<ProgramToastPayload | null>(null);

  const hide = useCallback(() => setToast(null), []);
  const show = useCallback(
    (
      tone: ProgramToastTone,
      title: string,
      description?: string,
      action?: { label: string; onClick: () => void },
    ) => {
      setToast({
        tone,
        title,
        description,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
    },
    [],
  );

  const node = <ProgramToast toast={toast} onClose={hide} />;
  return { show, hide, node };
}
