"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CornerUpLeft,
  Eye,
  FileText,
  Image as ImageIcon,
  Link2,
  Phone,
  Video,
  Zap,
} from "lucide-react";
import {
  parseWhatsAppText,
  resolvePreviewVariables,
  type PreviewSampleContext,
} from "./composer-utils";
import { getTemplateVarLabel, WrappableSlug } from "./TemplatePreviewText";

export interface InspectorButtonItem {
  type?: string;
  text?: string;
  url?: string;
  phone_number?: string;
  phone?: string;
}

export interface InspectorStatItem {
  label: string;
  value: string;
}

export interface TemplateInspectorProps {
  kicker?: string;
  title: string;
  subtitle?: string;
  statusLabel?: string;
  statusTone?: "is-approved" | "is-pending" | "is-rejected" | "is-draft" | "is-disabled";
  headerType?: string;
  headerText?: string;
  bodyText: string;
  footerText?: string;
  buttons?: InspectorButtonItem[];
  previewContext?: PreviewSampleContext;
  rejectReason?: string;
  rejectDetail?: string;
  usageLabel?: string;
  usageHref?: string;
  stats?: InspectorStatItem[];
  actions?: React.ReactNode;
}

const MEDIA_LABEL: Record<string, string> = {
  IMAGE: "Görsel başlık",
  VIDEO: "Video başlık",
  DOCUMENT: "Belge (PDF) başlık",
};

export function extractTemplateVariables(text: string): string[] {
  const found = Array.from((text || "").matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)).map(
    (m) => m[1],
  );
  return Array.from(new Set(found));
}

export default function TemplateInspectorPanel({
  kicker = "Canlı Müfettiş",
  title,
  subtitle,
  statusLabel,
  statusTone = "is-draft",
  headerType,
  headerText,
  bodyText,
  footerText,
  buttons = [],
  previewContext,
  rejectReason,
  rejectDetail,
  usageLabel,
  usageHref,
  stats = [],
  actions,
}: TemplateInspectorProps) {
  const [previewMode, setPreviewMode] = useState<"sample" | "vars">("sample");

  const variables = useMemo(
    () => extractTemplateVariables(`${headerText || ""}\n${bodyText || ""}\n${footerText || ""}`),
    [headerText, bodyText, footerText],
  );

  const renderedBody = useMemo(() => {
    const source =
      previewMode === "sample"
        ? resolvePreviewVariables(bodyText || "", previewContext, {
            normalizeParamValues: true,
          })
        : bodyText || "";
    return parseWhatsAppText(source);
  }, [bodyText, previewContext, previewMode]);

  const renderedHeader = useMemo(() => {
    if (!headerText) return "";
    return previewMode === "sample"
      ? resolvePreviewVariables(headerText, previewContext)
      : headerText;
  }, [headerText, previewContext, previewMode]);

  const renderedFooter = useMemo(() => {
    if (!footerText) return "";
    return previewMode === "sample"
      ? resolvePreviewVariables(footerText, previewContext)
      : footerText;
  }, [footerText, previewContext, previewMode]);

  const now = useMemo(
    () => new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }),
    [],
  );

  const normHeaderType = (headerType || "NONE").toUpperCase();

  return (
    <aside className="st-inspector" aria-label="Şablon canlı önizleme">
      <header className="st-insp-head">
        <div className="st-insp-title-wrap">
          <span className="st-insp-kicker">{kicker}</span>
          <h2 className="st-insp-slug" title={title}>
            <WrappableSlug text={title} />
          </h2>
          {subtitle ? <span className="st-subline">{subtitle}</span> : null}
        </div>
        {statusLabel ? (
          <span className={`st-badge ${statusTone}`}>
            <span className="st-badge-dot" aria-hidden="true" />
            {statusLabel}
          </span>
        ) : null}
      </header>

      <div className="st-insp-canvas">
        <div className="st-wa-card">
          {normHeaderType === "TEXT" && renderedHeader ? (
            <p className="st-wa-header">{renderedHeader}</p>
          ) : null}
          {normHeaderType === "IMAGE" || normHeaderType === "VIDEO" || normHeaderType === "DOCUMENT" ? (
            <div className="st-wa-media">
              {normHeaderType === "IMAGE" ? (
                <ImageIcon size={15} strokeWidth={2} aria-hidden="true" />
              ) : normHeaderType === "VIDEO" ? (
                <Video size={15} strokeWidth={2} aria-hidden="true" />
              ) : (
                <FileText size={15} strokeWidth={2} aria-hidden="true" />
              )}
              <span>{MEDIA_LABEL[normHeaderType]}</span>
            </div>
          ) : null}

          <p className="st-wa-body">
            {renderedBody.length ? (
              renderedBody.map((seg, i) =>
                seg.type === "bold" ? (
                  <strong key={i}>{seg.content}</strong>
                ) : seg.type === "italic" ? (
                  <em key={i}>{seg.content}</em>
                ) : seg.type === "strike" ? (
                  <s key={i}>{seg.content}</s>
                ) : seg.type === "mono" || seg.type === "code" ? (
                  <code key={i}>{seg.content}</code>
                ) : seg.type === "variable" ? (
                  <span key={i} className="st-wa-var">
                    {seg.content}
                  </span>
                ) : (
                  <span key={i}>{seg.content}</span>
                ),
              )
            ) : (
              <span>İçerik önizlemesi yok</span>
            )}
          </p>

          <div className="st-wa-foot">
            <span className="st-wa-footer-text">{renderedFooter}</span>
            <span className="st-wa-time">{now} ✓✓</span>
          </div>

          {buttons.length > 0 ? (
            <div className="st-wa-buttons">
              {buttons.map((b, idx) => (
                <div key={idx} className="st-wa-btn-row">
                  {b.type === "URL" ? (
                    <Link2 size={13} strokeWidth={2} aria-hidden="true" />
                  ) : b.type === "PHONE_NUMBER" || b.type === "PHONE" ? (
                    <Phone size={13} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <CornerUpLeft size={13} strokeWidth={2} aria-hidden="true" />
                  )}
                  <span>{b.text || "Buton"}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="st-insp-body">
        {rejectReason ? (
          <div className="st-insp-alert" role="alert">
            <AlertTriangle size={15} strokeWidth={2} aria-hidden="true" />
            <div>
              <strong>Meta Red Nedeni</strong>
              <span>{rejectReason}</span>
              {rejectDetail ? <div>{rejectDetail}</div> : null}
            </div>
          </div>
        ) : null}

        {usageLabel ? (
          usageHref ? (
            <a className="st-insp-meta-box" href={usageHref} title={usageLabel}>
              <Zap size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{usageLabel}</span>
            </a>
          ) : (
            <div className="st-insp-meta-box" title={usageLabel}>
              <Zap size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{usageLabel}</span>
            </div>
          )
        ) : null}

        {stats.length > 0 ? (
          <div className="st-insp-stats">
            {stats.map((s) => (
              <div key={s.label} className="st-insp-stat">
                <span>{s.label}</span>
                <strong>{s.value}</strong>
              </div>
            ))}
          </div>
        ) : null}

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="st-insp-vars-head">
            <h3>
              Eşleştirilen Değişkenler{" "}
              <span className="st-insp-vars-count">({variables.length})</span>
            </h3>
            {variables.length > 0 ? (
              <div className="st-insp-preview-toggle" role="group" aria-label="Önizleme modu">
                <button
                  type="button"
                  aria-pressed={previewMode === "sample"}
                  className={previewMode === "sample" ? "is-active" : ""}
                  onClick={() => setPreviewMode("sample")}
                >
                  Örnek
                </button>
                <button
                  type="button"
                  aria-pressed={previewMode === "vars"}
                  className={previewMode === "vars" ? "is-active" : ""}
                  onClick={() => setPreviewMode("vars")}
                >
                  Değişken
                </button>
              </div>
            ) : null}
          </div>

          {variables.length > 0 ? (
            <div className="st-insp-vars-list">
              {variables.slice(0, 8).map((v) => (
                <div key={v} className="st-insp-var-row">
                  <span className="st-insp-var-key">{`{{${v}}}`}</span>
                  <span className="st-insp-var-label" title={getTemplateVarLabel(v)}>
                    {getTemplateVarLabel(v)}
                  </span>
                </div>
              ))}
              {variables.length > 8 ? (
                <span className="st-insp-vars-count" style={{ paddingLeft: 4 }}>
                  +{variables.length - 8} değişken daha
                </span>
              ) : null}
            </div>
          ) : (
            <p className="st-subline" style={{ whiteSpace: "normal", maxWidth: "none" }}>
              <Eye size={12} style={{ verticalAlign: "-1px", marginRight: 4 }} aria-hidden="true" />
              Bu şablonda dinamik değişken kullanılmıyor.
            </p>
          )}
        </div>

        {actions ? <div className="st-insp-actions">{actions}</div> : null}
      </div>
    </aside>
  );
}
