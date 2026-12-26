"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { Download, MessageCircle, Send, X } from "lucide-react";
import { newOperationKey } from "@/lib/operation-key";
import {
  downloadAssignmentServerPdf,
  fetchAssignmentNotifyJob,
  previewAssignmentNotify,
  sendAssignmentNotify,
  type AssignmentNotifyRecipient,
  type AssignmentNotifyType,
} from "@/lib/resources-api";

const TYPE_LABELS: Record<AssignmentNotifyType, string> = {
  plan: "Ödev planı",
  report: "Ödev kontrol raporu",
};

interface AssignmentNotifySendModalProps {
  assignmentId: number;
  notifyType: AssignmentNotifyType;
  studentName?: string;
  /** Rapor gönderiminde sunucu PDF yönü */
  reportOrientation?: "portrait" | "landscape";
  onClose: () => void;
  onSent?: (sent: number, details?: NotifySentDetail[]) => void;
  /** Kontrol raporu gönderildikten sonra "Yeni ödev ver" kısayolu */
  assignHomeworkHref?: string | null;
}

export interface NotifySentDetail {
  recipient_type: string;
  display_name: string;
  telefon: string;
  message_status: string;
}

export function formatNotifySentToast(sent: number, details?: NotifySentDetail[]): string {
  const states: Record<string, string> = {
    PENDING: "Kuyrukta", SENDING: "İşleniyor", SENT: "Sağlayıcıya iletildi",
    DELIVERED: "Teslim edildi", READ: "Okundu", FAILED: "Başarısız", UNKNOWN: "Gönderim sonucu belirsiz",
  };
  if (!details?.length) return `${sent} alıcı için işlem kaydedildi. Teslim durumunu iletişim ekranından takip edebilirsiniz.`;
  return details.map((d) => `${d.display_name}: ${states[d.message_status] || "Kuyrukta"}`).join(" · ");
}

function recipientKey(r: AssignmentNotifyRecipient): string {
  if (r.recipient_type === "ogrenci") return `ogrenci:${r.ogrenci_id}`;
  return `veli:${r.ogrenci_id}:${r.veli_id}`;
}

function formatSendHistory(r: AssignmentNotifyRecipient): string | null {
  const count = r.send_count ?? 0;
  if (count <= 0) return null;
  const last = r.last_sent_at ? `Son: ${r.last_sent_at}` : "";
  return `${count} gönderim kaydı${count > 15 ? " · Son 15 işlem gösteriliyor" : ""}${last ? ` · ${last}` : ""}`;
}

export default function AssignmentNotifySendModal({
  assignmentId,
  notifyType,
  studentName,
  reportOrientation,
  onClose,
  onSent,
  assignHomeworkHref,
}: AssignmentNotifySendModalProps) {
  const [loading, setLoading] = useState(true);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const sendingRef = useRef(false);
  const mounted = useRef(true);
  const sendController = useRef<AbortController | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; sendController.current?.abort(); }; }, []);
  const [sending, setSending] = useState(false);
  const [sendPhase, setSendPhase] = useState("");
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [previewTitle, setPreviewTitle] = useState("");
  const [operationLedgerEnabled, setOperationLedgerEnabled] = useState(false);
  const [sendMode, setSendMode] = useState<"document" | "meta_template">("document");
  const [metaTplVeli, setMetaTplVeli] = useState("");
  const [metaTplOgrenci, setMetaTplOgrenci] = useState("");
  const [recipients, setRecipients] = useState<AssignmentNotifyRecipient[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    (async () => {
      setLoading(true);
      setError("");
      try {
        const res = await previewAssignmentNotify(assignmentId, notifyType, controller.signal);
        if (!res.success || !res.data) {
          throw new Error((res as { error?: string }).error || "Önizleme yüklenemedi");
        }
        if (!cancelled) {
          setOperationLedgerEnabled(res.data.operation_ledger_enabled === true);
          setPreviewTitle(res.data.assignment_title || "");
          setSendMode(res.data.send_mode === "meta_template" ? "meta_template" : "document");
          setMetaTplVeli(res.data.meta_template_veli || "");
          setMetaTplOgrenci(res.data.meta_template_ogrenci || "");
          setRecipients(res.data.recipients || []);
          const initialExcluded = new Set<string>();
          for (const r of res.data.recipients || []) {
            if (r.skip_reason || r.send_history?.some((history) => history.status === "UNKNOWN")) initialExcluded.add(recipientKey(r));
          }
          setExcluded(initialExcluded);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error && e.name === "AbortError" ? "Alıcılar zamanında yüklenemedi. Yeniden deneyin." : e instanceof Error ? e.message : "Önizleme yüklenemedi.");
      } finally {
        clearTimeout(timer);
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
  }, [assignmentId, notifyType, previewAttempt]);

  const sendable = useMemo(
    () => recipients.filter((r) => {
      if (r.skip_reason) return false;
      return !excluded.has(recipientKey(r));
    }),
    [recipients, excluded],
  );

  const toggle = useCallback((r: AssignmentNotifyRecipient) => {
    const key = recipientKey(r);
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleDownloadPdf = async () => {
    setPdfBusy(true);
    setPdfError("");
    try {
      await downloadAssignmentServerPdf(
        assignmentId,
        notifyType,
        notifyType === "report" ? (reportOrientation || "portrait") : "portrait",
      );
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : "PDF indirilemedi");
    } finally {
      setPdfBusy(false);
    }
  };

  const handleSend = async () => {
    if (sendable.length === 0 || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError("");
    setSuccessMsg("");
    setPdfError("");
    try {
      const veliIds = sendable
        .filter((r) => r.recipient_type === "veli" && r.veli_id)
        .map((r) => r.veli_id as number);
      const includeStudent = sendable.some((r) => r.recipient_type === "ogrenci");

      const storageKey = `odev-send:${assignmentId}:${notifyType}:${JSON.stringify([veliIds, includeStudent, reportOrientation, localStorage.getItem("3k_active_kurum"), localStorage.getItem("3k_active_sube"), localStorage.getItem("3k_active_egitim_yili")])}`;
      let operationKey = sessionStorage.getItem(storageKey);
      if (!operationKey) {
        operationKey = newOperationKey();
        sessionStorage.setItem(storageKey, operationKey);
      }
      setSendPhase("İşlem kaydediliyor…");
      let res = await sendAssignmentNotify(assignmentId, {
        notify_type: notifyType,
        async: operationLedgerEnabled, retry: true, idempotency_key: operationKey,
        veli_ids: veliIds,
        include_student: includeStudent,
        orientation: notifyType === "report" ? reportOrientation : "portrait",
      });

      const deadline = Date.now() + 120000;
      while (res.success && res.data?.job_id && ["PENDING", "PROCESSING"].includes(res.data.status || "")) {
        if (!mounted.current) return;
        if (Date.now() >= deadline) throw new Error("İşlem arka planda devam ediyor. Yeniden denemeniz aynı işlem kaydını kontrol eder; ikinci gönderim oluşturmaz.");
        setSendPhase(res.data.status === "PENDING" ? "İş kuyruğunda…" : "PDF hazırlanıyor…");
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (!mounted.current) return;
        const controller = new AbortController();
        sendController.current = controller;
        const timer = setTimeout(() => controller.abort(), 15000);
        try { res = await fetchAssignmentNotifyJob(assignmentId, res.data.job_id, controller.signal); }
        finally { clearTimeout(timer); }
      }
      if (!mounted.current) return;
      if (res.data?.status === "FAILED") {
        throw new Error(res.data.error || "PDF veya gönderim hazırlığı başarısız. Yeniden deneyebilirsiniz.");
      }
      if (res.success) sessionStorage.removeItem(storageKey);

      if (!res.success) {
        throw new Error((res as { error?: string }).error || "Gönderim başarısız");
      }

      const warning = (res as { warning?: string }).warning;
      const sentCount = res.data?.sent ?? 0;
      const skipped = res.data?.skipped ?? 0;
      const extraErrors = res.data?.errors ?? [];

      if (sentCount === 0) {
        throw new Error(extraErrors[0] || warning || "Hiçbir alıcıya gönderilemedi.");
      }

      onSent?.(sentCount, res.data?.sent_details);
      if (!mounted.current) return;

      const base = formatNotifySentToast(sentCount, res.data?.sent_details);
      const extra = warning || (skipped > 0 && extraErrors.length > 0 ? extraErrors[0] : "");
      setSuccessMsg(extra ? `${base} ${extra}`.trim() : base);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error && e.name === "AbortError" ? "İşlem yanıtı alınamadı. Yeniden denemeniz aynı işlem kaydını kontrol eder." : e instanceof Error ? e.message : "Gönderim hatası");
    } finally {
      sendingRef.current = false;
      if (mounted.current) { setSending(false); setSendPhase(""); }
    }
  };

  const sendButtonLabel = sending
    ? (sendPhase || "Gönderiliyor…")
    : `${sendable.length} kişiye gönder`;

  return (
    <div
      className="odev-notify-overlay wa-modal-backdrop"
      onClick={(e) => { if (e.target === e.currentTarget && !sending) onClose(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 3000,
        display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
      }}
    >
      <div className="wa-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="wa-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
            <span className="wa-modal-icon" aria-hidden>
              <MessageCircle size={18} strokeWidth={2.2} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 className="wa-modal-title">
                WhatsApp — {TYPE_LABELS[notifyType]}
              </h3>
              <p className="wa-modal-sub">
                {studentName || previewTitle} · {sendable.length} alıcı seçili · sunucuda PDF oluşturulacak
              </p>
            </div>
          </div>
          <button type="button" className="wa-modal-close" onClick={onClose} disabled={sending} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        {!loading && sendMode === "meta_template" && (
          <div className="wa-modal-banner">
            Veli ve öğrenci WhatsApp’ta ödev metnini ve PDF planını aynı mesajda görür.
          </div>
        )}

        {loading ? (
          <div className="wa-modal-loading">Alıcılar yükleniyor…</div>
        ) : successMsg ? (
          <div className="wa-modal-state">
            <div className="wa-modal-success">{successMsg}</div>
            <p className="wa-modal-sub" style={{ marginBottom: 16 }}>
              Aynı PDF’i istediğiniz zaman ödev detayından veya buradan yeniden indirebilirsiniz.
            </p>
            {pdfError && <div className="wa-modal-error" style={{ marginBottom: 10 }}>{pdfError}</div>}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {assignHomeworkHref && notifyType === "report" && (
                <Link href={assignHomeworkHref} className="wa-btn-primary">
                  Yeni ödev ver
                </Link>
              )}
              <button type="button" className="wa-btn-secondary" onClick={handleDownloadPdf} disabled={pdfBusy}>
                <Download size={14} strokeWidth={2.2} />
                {pdfBusy ? "PDF hazırlanıyor…" : "PDF indir"}
              </button>
              <button type="button" className="wa-btn-success" onClick={onClose}>
                Kapat
              </button>
            </div>
          </div>
        ) : error ? (
          <div className="wa-modal-state">
            <div className="wa-modal-error" style={{ marginBottom: 12 }}>{error}</div>
            <button
              type="button"
              className="wa-btn-secondary"
              onClick={() => { setError(""); setPreviewAttempt((n) => n + 1); }}
            >
              Yeniden yükle
            </button>
          </div>
        ) : (
          <div className="wa-modal-body">
            {recipients.map((r) => {
              const key = recipientKey(r);
              const blocked = Boolean(r.skip_reason);
              const checked = !blocked && !excluded.has(key);
              const typeLabel = r.recipient_type === "ogrenci" ? "Öğrenci" : "Veli";
              const historyLabel = formatSendHistory(r);
              return (
                <div
                  key={key}
                  className="wa-recipient-row"
                  style={{ opacity: blocked ? 0.55 : 1 }}
                >
                  <label style={{ display: "flex", alignItems: "flex-start", paddingTop: 2 }}>
                    {!blocked && (
                      <input type="checkbox" checked={checked} onChange={() => toggle(r)} />
                    )}
                  </label>
                  <div>
                    <div className="wa-recipient-name">
                      {typeLabel}: {r.display_name || "—"}
                      {r.telefon ? ` · ${r.telefon}` : ""}
                    </div>
                    {r.skip_reason && (
                      <div className="wa-recipient-warn">{r.skip_reason}</div>
                    )}
                    {historyLabel && (
                      <div className="wa-recipient-history">
                        <Send size={11} strokeWidth={2.2} aria-hidden />
                        <span>{historyLabel}</span>
                      </div>
                    )}
                    {r.send_history?.some((history) => history.status === "UNKNOWN") && (
                      <div role="alert" className="wa-recipient-warn" style={{ marginTop: 6 }}>
                        Önceki gönderimin sonucu belirsiz. Yeniden gönderim çift mesaja yol açabilir.
                        İletişim geçmişini doğruladıktan sonra alıcıyı elle seçebilirsiniz.
                      </div>
                    )}
                    {(r.send_history?.length ?? 0) > 0 && (
                      <details className="wa-recipient-details">
                        <summary style={{ cursor: "pointer" }}>Gönderim geçmişi</summary>
                        <ul style={{ margin: "4px 0 0", paddingLeft: 16 }}>
                          {r.send_history!.map((h, i) => (
                            <li key={i}>{h.sent_at} · {h.status}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    <div className="wa-recipient-preview">{r.body}</div>
                  </div>
                </div>
              );
            })}
            {recipients.length === 0 && (
              <div className="wa-modal-loading">Gönderilecek alıcı bulunamadı.</div>
            )}
          </div>
        )}

        {!successMsg && !error && (
          <div className="wa-modal-foot">
            <button type="button" className="wa-btn-secondary" onClick={onClose} disabled={sending}>
              Vazgeç
            </button>
            <button
              type="button"
              className="wa-btn-success"
              onClick={handleSend}
              disabled={sending || loading || sendable.length === 0 || Boolean(successMsg)}
            >
              <Send size={14} strokeWidth={2.2} />
              <span>{sendButtonLabel}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
