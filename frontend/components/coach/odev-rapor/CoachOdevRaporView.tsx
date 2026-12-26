"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ChevronLeft,
  Download,
  Loader2,
  MessageCircle,
  Printer,
  RefreshCw,
} from "lucide-react";
import { getContextHeaders } from "@/lib/api";
import { fetchAssignmentReport } from "@/lib/resources-api";
import { downloadBlob } from "@/lib/download-file";
import AssignmentNotifySendModal, { formatNotifySentToast } from "@/components/odev/AssignmentNotifySendModal";
import { useOdevKontrolPaths, buildNewAssignmentFromKontrolHref } from "@/components/odev/OdevKontrolPaths";
import "./coach-odev-rapor.css";

export default function CoachOdevRaporView({
  initialOrientation = "portrait",
}: {
  printMode?: boolean;
  initialOrientation?: "portrait" | "landscape";
}) {
  const params = useParams();
  const assignmentId = String(params?.id || "");
  const paths = useOdevKontrolPaths();

  const [orientation, setOrientation] = useState<"portrait" | "landscape">(initialOrientation);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>(`odev-rapor-${assignmentId}.pdf`);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showSendModal, setShowSendModal] = useState(false);
  const [meta, setMeta] = useState<{ studentName: string; studentId?: number; title: string }>({
    studentName: "",
    title: "",
  });

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const currentUrlRef = useRef<string | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Başlık ve WhatsApp modalı için hafif meta bilgisi
  useEffect(() => {
    const id = Number(assignmentId);
    if (!id) return;
    let alive = true;
    fetchAssignmentReport(id)
      .then((res) => {
        if (!alive || !res.success || !res.data) return;
        const d = res.data as {
          student_name?: string;
          student_info?: { id?: number } | null;
          title?: string;
        };
        setMeta({
          studentName: d.student_name || "",
          studentId: d.student_info?.id,
          title: d.title || "",
        });
      })
      .catch(() => {
        /* meta isteğe bağlı */
      });
    return () => {
      alive = false;
    };
  }, [assignmentId]);

  // Tek kaynak: sunucudan üretilen resmi PDF blob'u (önizleme = indirilen = yazdırılan)
  const loadPdf = useCallback(
    async (orient: "portrait" | "landscape") => {
      const id = Number(assignmentId);
      if (!id) {
        setLoading(false);
        setError("Geçersiz ödev numarası.");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/coaching/manual-assignments/assignments/${id}/report-pdf/?orientation=${orient}`,
          {
            method: "GET",
            credentials: "include",
            headers: getContextHeaders(),
          },
        );
        if (!res.ok) {
          throw new Error(`PDF yüklenemedi (${res.status})`);
        }
        const blob = await res.blob();
        const cd = res.headers.get("Content-Disposition") || "";
        const match = /filename="?([^";]+)"?/i.exec(cd);
        const filename = match?.[1] || `odev-rapor-${id}.pdf`;

        if (currentUrlRef.current) {
          URL.revokeObjectURL(currentUrlRef.current);
        }
        const objectUrl = URL.createObjectURL(blob);
        currentUrlRef.current = objectUrl;
        setPdfBlob(blob);
        setPdfUrl(objectUrl);
        setPdfFilename(filename);
      } catch (e) {
        setError(e instanceof Error ? e.message : "PDF önizlemesi hazırlanamadı.");
        setPdfBlob(null);
        setPdfUrl(null);
      } finally {
        setLoading(false);
      }
    },
    [assignmentId],
  );

  useEffect(() => {
    void loadPdf(orientation);
  }, [loadPdf, orientation]);

  useEffect(() => {
    return () => {
      if (currentUrlRef.current) {
        URL.revokeObjectURL(currentUrlRef.current);
        currentUrlRef.current = null;
      }
    };
  }, []);

  const handleDownload = useCallback(() => {
    if (!pdfBlob) return;
    downloadBlob(pdfBlob, pdfFilename);
    flash("PDF indirildi");
  }, [pdfBlob, pdfFilename, flash]);

  const handlePrint = useCallback(() => {
    if (!pdfUrl) return;
    const win = iframeRef.current?.contentWindow;
    if (win) {
      try {
        win.focus();
        win.print();
        return;
      } catch {
        /* fallback */
      }
    }
    window.open(pdfUrl, "_blank", "noopener,noreferrer");
  }, [pdfUrl]);

  const assignHomeworkHref =
    meta.studentId && paths.newAssignment
      ? buildNewAssignmentFromKontrolHref(paths.newAssignment, {
          studentId: meta.studentId,
          returnPath: paths.detail(assignmentId),
          kontrolAssignmentId: Number(assignmentId),
          kontrolDone: true,
        })
      : null;

  return (
    <div className="crp-root crp-pdf-viewer-root">
      {toast && <div className="crp-toast">{toast}</div>}

      {/* Tek birleşik araç çubuğu — önizleme, indirme, yazdırma, gönderim aynı PDF */}
      <header className="crp-topbar">
        <div className="crp-topbar-left">
          <Link href={paths.detail(assignmentId)} className="crp-back-btn" title="Ödev detayına dön" aria-label="Geri">
            <ChevronLeft size={17} strokeWidth={2.2} />
          </Link>
          <div className="crp-topbar-title">
            <h1>{meta.title ? `${meta.title} — Rapor` : "Ödev Sonuç Raporu"}</h1>
            <span>
              {meta.studentName ? `${meta.studentName} · ` : ""}ÖSR-{assignmentId}
            </span>
          </div>
        </div>

        <div className="crp-topbar-actions">
          <div className="crp-seg" role="group" aria-label="PDF yönü">
            <button
              type="button"
              className={orientation === "portrait" ? "is-active" : undefined}
              onClick={() => setOrientation("portrait")}
              disabled={loading}
            >
              Dikey
            </button>
            <button
              type="button"
              className={orientation === "landscape" ? "is-active" : undefined}
              onClick={() => setOrientation("landscape")}
              disabled={loading}
            >
              Yatay
            </button>
          </div>

          <button type="button" className="crp-btn" onClick={() => void loadPdf(orientation)} disabled={loading} title="Yenile">
            <RefreshCw size={14} strokeWidth={2} className={loading ? "crp-spin" : undefined} />
          </button>

          <button type="button" className="crp-btn" onClick={handlePrint} disabled={!pdfUrl || loading}>
            <Printer size={14} strokeWidth={2} />
            <span>Yazdır</span>
          </button>

          <button type="button" className="crp-btn is-primary" onClick={handleDownload} disabled={!pdfBlob || loading}>
            <Download size={14} strokeWidth={2} />
            <span>PDF İndir</span>
          </button>

          <button type="button" className="crp-btn is-wa" onClick={() => setShowSendModal(true)}>
            <MessageCircle size={14} strokeWidth={2} />
            <span>WhatsApp</span>
          </button>
        </div>
      </header>

      {/* Doğrudan gerçek PDF önizlemesi */}
      <div className="crp-pdf-frame-wrap">
        {loading ? (
          <div className="crp-pdf-state">
            <Loader2 size={24} className="crp-spin" />
            <span>PDF hazırlanıyor…</span>
          </div>
        ) : error || !pdfUrl ? (
          <div className="crp-pdf-state is-error">
            <AlertCircle size={24} />
            <span>{error || "PDF önizlemesi yüklenemedi."}</span>
            <button type="button" className="crp-btn" onClick={() => void loadPdf(orientation)}>
              Tekrar dene
            </button>
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            src={`${pdfUrl}#toolbar=0&navpanes=0&view=FitH`}
            title="Ödev Sonuç Raporu PDF Önizleme"
            className="crp-pdf-iframe"
          />
        )}
      </div>

      {showSendModal && (
        <AssignmentNotifySendModal
          assignmentId={Number(assignmentId)}
          notifyType="report"
          studentName={meta.studentName}
          onClose={() => setShowSendModal(false)}
          onSent={(sent, details) => flash(formatNotifySentToast(sent, details))}
          assignHomeworkHref={assignHomeworkHref}
        />
      )}
    </div>
  );
}
