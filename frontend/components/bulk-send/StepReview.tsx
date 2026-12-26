"use client";

import { useEffect, useState } from "react";

import { querySummary } from "@/app/admin/iletisim/toplu-gonder/audience-utils";
import AppDatePicker from "@/components/ui/AppDatePicker";
import {
  AudienceRecipientRow,
  CampaignAttachmentItem,
  accountLabel,
  fetchAudienceRecipients,
} from "@/lib/communication-api";

import { formatPhone } from "@/lib/phone-format";
import {
  MIN_SCHEDULE_LEAD_MS,
  QUIET_HOURS_LABEL,
  isApprovedTemplate,
  isQuietHour,
  metaCategoryLabel,
  missingVariableFields,
  needsAttachment,
  scheduleError,
  toLocalInputValue,
} from "./message-helpers";
import type { BulkSendDraft } from "./useBulkSendDraft";

export type ScheduleMode = "now" | "later";

interface Props {
  draft: BulkSendDraft;
  attachments: CampaignAttachmentItem[];
  previewText: string;
  scheduleMode: ScheduleMode;
  scheduledAt: string;
  onScheduleChange: (mode: ScheduleMode, value: string) => void;
  onGoToStep: (step: 1 | 2) => void;
  onOpenRecipients: () => void;
}

const SAMPLE_SIZE = 6;

/** 3. adım — son kontrol: kime, ne, hangi hat, ne zaman; eksikler tek listede. */
export default function StepReview({
  draft,
  attachments,
  previewText,
  scheduleMode,
  scheduledAt,
  onScheduleChange,
  onGoToStep,
  onOpenRecipients,
}: Props) {
  const { query, preview, selectedTemplate, variableValues, accounts, accountId, title, catalog } = draft;
  const [sample, setSample] = useState<AudienceRecipientRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSample(null);
    fetchAudienceRecipients(query, { page: 1, pageSize: SAMPLE_SIZE })
      .then((res) => { if (!cancelled) setSample(res.recipients || []); })
      .catch(() => { if (!cancelled) setSample([]); });
    return () => { cancelled = true; };
  }, [query]);

  const deliverable = preview?.deliverable_count ?? 0;
  const unsuitable = preview?.unsuitable_count ?? 0;
  const account = accounts.find((item) => item.id === accountId);
  const missingVars = missingVariableFields(selectedTemplate, variableValues);
  const attachmentNeeded = needsAttachment(selectedTemplate) && attachments.length === 0;
  const scheduleProblem = scheduleMode === "later" ? scheduleError(scheduledAt) : null;
  const sendAt = scheduleMode === "later" && !scheduleProblem ? new Date(scheduledAt) : new Date();
  const quiet = isQuietHour(sendAt);

  const checks: Array<{ label: string; value: string; ok: boolean; step?: 1 | 2 }> = [
    {
      label: "Kitle",
      value: deliverable > 0
        ? `${deliverable.toLocaleString("tr-TR")} kişi · ${querySummary(query, catalog)}`
        : "Alıcı yok",
      ok: deliverable > 0,
      step: 1,
    },
    {
      label: "Şablon",
      value: selectedTemplate
        ? `${selectedTemplate.name}${isApprovedTemplate(selectedTemplate) ? "" : " — onaylı değil"}`
        : "Seçilmedi",
      ok: Boolean(selectedTemplate) && isApprovedTemplate(selectedTemplate),
      step: 2,
    },
    {
      label: "Değişkenler",
      value: !selectedTemplate
        ? "Şablon bekleniyor"
        : missingVars.length
          ? `Eksik: ${missingVars.join(", ")}`
          : "Tamam",
      ok: Boolean(selectedTemplate) && missingVars.length === 0,
      step: 2,
    },
    {
      label: "Ek",
      value: attachmentNeeded
        ? "Şablon medya bekliyor"
        : attachments.length
          ? `${attachments.length} dosya`
          : "Gerekmiyor",
      ok: !attachmentNeeded,
      step: 2,
    },
    {
      label: "Hat",
      value: account
        ? `${accountLabel(account)}${account.send_error ? " — son gönderimde hata verdi" : ""}`
        : "Varsayılan",
      ok: !account?.send_error,
      step: 2,
    },
  ];

  const minSchedule = toLocalInputValue(new Date(Date.now() + MIN_SCHEDULE_LEAD_MS));
  const minDateIso = minSchedule.slice(0, 10);
  const datePart = scheduledAt && scheduledAt.includes("T") ? scheduledAt.split("T")[0] : "";
  const timePart = scheduledAt && scheduledAt.includes("T") ? scheduledAt.split("T")[1].slice(0, 5) : "10:00";

  const onScheduleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    event.preventDefault();
    if (scheduleMode === "now") {
      onScheduleChange("later", scheduledAt || nextMorningValue());
    } else {
      onScheduleChange("now", scheduledAt);
    }
  };

  return (
    <div className="bss-step">
      <section className="bss-panel bss-review-hero">
        <div className={`bss-hero-count${deliverable ? "" : " is-zero"}`}>
          <b>{deliverable.toLocaleString("tr-TR")}</b>
          <span>kişiye gönderilecek</span>
        </div>
        <div className="bss-meta-badges">
          <span className="bss-meta-pill">
            {account ? accountLabel(account) : "Varsayılan hat"}
          </span>
          {selectedTemplate?.meta_category && (
            <span className={`bss-cat-badge is-${String(selectedTemplate.meta_category).toLowerCase()}`}>
              {metaCategoryLabel(selectedTemplate.meta_category)}
            </span>
          )}
          {quiet && (
            <span className="bss-meta-pill is-warn">
              Sessiz saat · {QUIET_HOURS_LABEL}
            </span>
          )}
        </div>
        <p>
          {unsuitable > 0
            ? `${unsuitable.toLocaleString("tr-TR")} kişi telefonu olmadığı ya da izin vermediği için atlanacak.`
            : "Seçilen herkese ulaşılabiliyor."}
          {" "}Gönderim kuyruğa alınır; henüz gitmemiş mesajlar iptal edilebilir.
        </p>
        {title.trim() && <p className="bss-hero-title">Başlık: <strong>{title.trim()}</strong></p>}
      </section>

      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>Ne zaman?</h3>
            <p>Hemen gönderin ya da ileri bir saate zamanlayın.</p>
          </div>
        </header>
        <div className="bss-seg" role="radiogroup" aria-label="Gönderim zamanı" onKeyDown={onScheduleKeyDown}>
          <button
            type="button"
            role="radio"
            aria-checked={scheduleMode === "now"}
            tabIndex={scheduleMode === "now" ? 0 : -1}
            className={`bss-seg-btn${scheduleMode === "now" ? " is-on" : ""}`}
            onClick={() => onScheduleChange("now", scheduledAt)}
          >
            Hemen gönder
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={scheduleMode === "later"}
            tabIndex={scheduleMode === "later" ? 0 : -1}
            className={`bss-seg-btn${scheduleMode === "later" ? " is-on" : ""}`}
            onClick={() => onScheduleChange("later", scheduledAt || nextMorningValue())}
          >
            İleri tarihe zamanla
          </button>
        </div>
        {scheduleMode === "later" && (
          <div className="bss-field">
            <span>Gönderim zamanı</span>
            <div className="bss-datetime-row">
              <AppDatePicker
                value={datePart}
                minDate={minDateIso}
                placeholder="Tarih seçin"
                allowClear={false}
                status={scheduleProblem ? "error" : undefined}
                onChange={(isoDate: string) => {
                  if (!isoDate) return;
                  onScheduleChange("later", `${isoDate}T${timePart || "10:00"}`);
                }}
              />
              <input
                type="time"
                aria-label="Gönderim saati"
                className="bss-input bss-time-input"
                value={timePart}
                aria-invalid={Boolean(scheduleProblem)}
                onChange={(event) => {
                  const nextDate = datePart || minDateIso;
                  onScheduleChange("later", `${nextDate}T${event.target.value || "10:00"}`);
                }}
              />
            </div>
            <div className="bss-quick-times" role="group" aria-label="Hızlı zaman seçimi">
              {buildQuickScheduleSlots().map((slot) => (
                <button
                  key={slot.value}
                  type="button"
                  aria-pressed={scheduledAt === slot.value}
                  className={`bss-quick-time${scheduledAt === slot.value ? " is-on" : ""}`}
                  onClick={() => onScheduleChange("later", slot.value)}
                >
                  {slot.label}
                </button>
              ))}
            </div>
            {scheduleProblem ? (
              <small className="bss-field-error" role="alert">{scheduleProblem}</small>
            ) : (
              <small className="bss-field-note">
                Alıcı listesi gönderim anında yeniden hesaplanır. Zamanlanan gönderimi gönderim geçmişinden iptal edebilirsiniz.
              </small>
            )}
          </div>
        )}
        {quiet && !scheduleProblem && (
          <p className="bss-alert tone-warn" role="status">
            Gönderim {QUIET_HOURS_LABEL} arasına denk geliyor. Veliler için rahatsız edici olabilir; sabaha zamanlamayı düşünün.
          </p>
        )}
      </section>

      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>Son kontrol</h3>
            <p>Eksik varsa satırdaki bağlantıdan dönün.</p>
          </div>
        </header>
        <ul className="bss-checks">
          {checks.map((check) => (
            <li key={check.label} className={check.ok ? "is-ok" : "is-bad"}>
              <span className="bss-checks-mark" aria-hidden="true">{check.ok ? "✓" : "!"}</span>
              <span className="bss-checks-text">
                <strong>{check.label}</strong>
                <span>{check.value}</span>
              </span>
              {check.step && (
                <button type="button" className="bss-link" onClick={() => onGoToStep(check.step!)}>
                  {check.ok ? "Düzenle" : "Düzelt"}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {previewText && (
        <section className="bss-panel bss-mobile-only-msg">
          <header className="bss-panel-head">
            <div>
              <h3>Giden mesaj</h3>
              <p>Değişkenler her alıcıda kendi bilgisiyle dolar.</p>
            </div>
            <button type="button" className="bss-link" onClick={() => onGoToStep(2)}>Düzenle</button>
          </header>
          <p className="bss-message-text">{previewText}</p>
        </section>
      )}

      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>İlk alıcılar</h3>
            <p>Listenin başından örnek.</p>
          </div>
          <button type="button" className="bss-link" onClick={onOpenRecipients}>Tüm listeyi aç</button>
        </header>
        {sample === null ? (
          <div className="bss-tpl-list">
            <div className="bss-skeleton" />
            <div className="bss-skeleton" />
          </div>
        ) : sample.length === 0 ? (
          <p className="bss-hint">Liste alınamadı. Yukarıdaki sayı yine de geçerlidir.</p>
        ) : (
          <ul className="bss-sample">
            {sample.map((row) => (
              <li key={row.key}>
                <strong>{row.display_name}</strong>
                <span>{[row.covered_students, row.phone ? formatPhone(row.phone) : "", row.class_or_role, row.sube_name].filter(Boolean).join(" · ") || "—"}</span>
              </li>
            ))}
            {deliverable > sample.length && (
              <li className="is-more">ve {(deliverable - sample.length).toLocaleString("tr-TR")} kişi daha</li>
            )}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Zamanlamaya geçince önerilen değer: ertesi sabah 10:00. */
function nextMorningValue(): string {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(10, 0, 0, 0);
  return toLocalInputValue(at);
}

function buildQuickScheduleSlots(): Array<{ label: string; value: string }> {
  const mk = (dayOffset: number, hour: number, minute: number) => {
    const d = new Date();
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, minute, 0, 0);
    return toLocalInputValue(d);
  };
  const now = new Date();
  const daysToMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    { label: "Yarın 09:00", value: mk(1, 9, 0) },
    { label: "Yarın 14:00", value: mk(1, 14, 0) },
    { label: "Pazartesi 09:00", value: mk(daysToMonday, 9, 0) },
  ];
}
