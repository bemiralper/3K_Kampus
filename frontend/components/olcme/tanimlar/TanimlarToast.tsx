'use client';

import { AlertCircle, CheckCircle2 } from 'lucide-react';
import t from './tanimlar.module.css';

export default function TanimlarToast({
  toast,
}: {
  toast: { msg: string; type: 'success' | 'error' } | null;
}) {
  if (!toast) return null;
  return (
    <div
      className={`${t.toast} ${toast.type === 'success' ? t.toastOk : t.toastErr}`}
      role={toast.type === 'error' ? 'alert' : 'status'}
    >
      {toast.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
      <span>{toast.msg}</span>
    </div>
  );
}
