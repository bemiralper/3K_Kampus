'use client';

import React, { useMemo, useRef, useCallback, useEffect, useState } from 'react';
import { Download, Printer, Send, X } from 'lucide-react';
import type { SelectedContent, ContentTaskHistory } from '../types';
import { useVectorPrint } from '@/lib/useVectorPrint';
import AssignmentNotifySendModal from '@/components/odev/AssignmentNotifySendModal';
import OdevPlanDocument from '@/components/odev/OdevPlanDocument';
import { buildPlanGroupsFromSelected } from '@/components/odev/odevPlanTypes';

interface PrintPreviewProps {
  studentName: string;
  studentPhoto?: string;
  coachName: string;
  title: string;
  notes: string;
  dueDate: string;
  items: SelectedContent[];
  contentNotes: Record<number, string>;
  taskHistory?: ContentTaskHistory;
  assignmentId?: number;
  /** Kayıt yoksa önce kaydedip WhatsApp modalını açar */
  onRequestSaveAndSend?: () => void | Promise<void>;
  /** WhatsApp gönderim penceresi kapanınca (gönderildi / iptal) */
  onNotifyClose?: () => void;
  sendBusy?: boolean;
  onClose: () => void;
}

export default function PrintPreview({
  studentName, studentPhoto, coachName, title, notes, dueDate, items, contentNotes, taskHistory = {},
  assignmentId, onRequestSaveAndSend, onNotifyClose, sendBusy = false, onClose,
}: PrintPreviewProps) {
  const printRef = useRef<HTMLDivElement>(null);

  /* ─── Escape key ile modal kapat ─── */
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const todayStr = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  const dueStr = dueDate
    ? new Date(dueDate).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })
    : '';

  /* ─── Gruplama: Ders → Kitap → Ünite → Konu → Test ─── */
  const cartGroups = useMemo(
    () => buildPlanGroupsFromSelected(items, contentNotes),
    [items, contentNotes],
  );

  const totalQ = items.reduce((s, c) => s + (c.questionCount || 0), 0);
  const totalP = items.reduce((s, c) => s + (c.pageCount || 0), 0);
  const itemCount = items.length;

  const [pdfBusy, setPdfBusy] = useState(false);
  const [showSendModal, setShowSendModal] = useState(false);
  const [sendToast, setSendToast] = useState<string | null>(null);

  const { print: printVector } = useVectorPrint({
    title: `Ödev - ${title || 'plan'} - ${studentName}`,
    orientation: 'portrait',
    marginMm: '6mm 6mm',
    externalRef: printRef as React.RefObject<HTMLDivElement>,
  });

  const handlePDFA4 = useCallback(async () => {
    setPdfBusy(true);
    try {
      await printVector();
    } finally {
      setPdfBusy(false);
    }
  }, [printVector]);

  const handleDownload = handlePDFA4;

  return (
    <div className="pp-backdrop">
      <div className="pp-shell">
        {/* ── Toolbar ── */}
        <div className="pp-toolbar">
          <h3 className="pp-title">Yazdırma Önizleme</h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button onClick={handlePDFA4} disabled={pdfBusy} className="pp-btn-primary">
              <Printer size={14} strokeWidth={2.2} />
              <span>{pdfBusy ? 'Hazırlanıyor…' : 'Yazdır / PDF'}</span>
            </button>
            <button onClick={handleDownload} disabled={pdfBusy} className="pp-btn-secondary">
              <Download size={14} strokeWidth={2.2} />
              <span>İndir</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                if (assignmentId) {
                  setShowSendModal(true);
                  return;
                }
                if (onRequestSaveAndSend) {
                  await onRequestSaveAndSend();
                  return;
                }
                setSendToast('Önce ödevi kaydedin');
                setTimeout(() => setSendToast(null), 3000);
              }}
              disabled={sendBusy}
              title="Veli ve öğrenciye ödev planı PDF'ini WhatsApp ile gönder"
              className="pp-btn-wa"
            >
              <Send size={13} strokeWidth={2.2} />
              <span>{sendBusy ? 'Kaydediliyor…' : 'WhatsApp Gönder'}</span>
            </button>
            <button onClick={onClose} className="pp-btn-close" aria-label="Kapat">
              <X size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        <OdevPlanDocument
          ref={printRef}
          studentName={studentName}
          studentPhoto={studentPhoto}
          coachName={coachName}
          title={title}
          notes={notes}
          assignedDateStr={todayStr}
          dueDateStr={dueStr}
          cartGroups={cartGroups}
          itemCount={itemCount}
          totalQuestions={totalQ}
          totalPages={totalP}
          taskHistory={taskHistory}
        />
      </div>

      {sendToast && (
        <div style={{
          position: "fixed", bottom: 24, right: 24, zIndex: 4000,
          background: sendToast.includes("kaydedin") ? "#b45309" : "#059669",
          color: "#fff", padding: "10px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600,
        }}>
          {sendToast}
        </div>
      )}

      {showSendModal && assignmentId && (
        <AssignmentNotifySendModal
          assignmentId={assignmentId}
          notifyType="plan"
          studentName={studentName}
          onClose={() => {
            setShowSendModal(false);
            onNotifyClose?.();
          }}
          onSent={(sent) => {
            setSendToast(`${sent} kişiye WhatsApp ile gönderildi`);
            setTimeout(() => setSendToast(null), 4000);
          }}
        />
      )}

    </div>
  );
}
