"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CommConfirmDialog,
  CommunicationPageShell,
  TemplateBindingSelect,
  WhatsAppPreviewBubble,
  type CommConfirmState,
} from "@/components/communication";
import { useHubActionsSlot } from "@/components/communication/useHubActionsSlot";
import { headerTypeOf } from "@/components/communication/MetaTemplateSelect";
import { eventTemplateGroup } from "@/components/communication/notification-event-utils";
import { resolvePreviewVariables } from "@/components/communication/composer-utils";
import { useLivePreviewContext } from "@/components/communication/useLivePreviewContext";
import "@/components/communication/communication.css";
import "@/components/communication/automation-console.css";
import "@/components/communication/templates-studio.css";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import { trIncludes } from "@/lib/text-format";
import {
  ArrowLeft,
  Bell,
  BookOpen,
  Briefcase,
  Cake,
  CalendarCheck2,
  Check,
  ChevronRight,
  ClipboardCheck,
  Copy,
  FileSignature,
  GraduationCap,
  Link2,
  MessageCircle,
  RefreshCw,
  Search,
  Users,
  Wallet,
  X,
} from "lucide-react";

function appendQuery(basePath: string, params: Record<string, string | undefined | null>): string {
  const [pathPart, existingQuery = ""] = basePath.split("?");
  const sp = new URLSearchParams(existingQuery);
  for (const [k, v] of Object.entries(params)) {
    if (v) sp.set(k, v);
  }
  const qs = sp.toString();
  return qs ? `${pathPart}?${qs}` : pathPart;
}
import {
  CommunicationPortalPaths,
  InboxPortal,
  MessageTemplateItem,
  NotificationEventCatalog,
  NotificationEventItem,
  NotificationEventSlot,
  NotificationPreviewResult,
  NotificationSendMode,
  NotificationStaffRecipientItem,
  WhatsAppAccount,
  WhatsAppMetaTemplateItem,
  communicationPortalPaths,
  deleteNotificationBinding,
  fetchLocalMetaTemplates,
  fetchNotificationEvents,
  fetchNotificationSchedule,
  fetchNotificationStaffRecipients,
  fetchTemplates,
  fetchWhatsAppAccounts,
  previewNotificationBinding,
  saveNotificationBinding,
  saveNotificationSchedule,
  saveNotificationStaffRecipients,
  seedAcademicScheduleTemplates,
  seedKayitSozlesmeTemplates,
  seedKutuphaneYoklamaTemplates,
  seedOzelDersTemplates,
  seedSinavTemplates,
  seedSinifYoklamaTemplates,
} from "@/lib/communication-api";
import { notifyCommunicationTemplateUsageChanged } from "@/lib/communication-template-usage-sync";

const RECIPIENT_LABELS: Record<string, string> = {
  VELI: "Veli",
  OGRENCI: "Öğrenci",
  PERSONEL: "Personel",
};

function RecipientRoleIcon({ type }: { type: string }) {
  if (type === "VELI") return <Users size={15} strokeWidth={2} />;
  if (type === "OGRENCI") return <GraduationCap size={15} strokeWidth={2} />;
  return <Briefcase size={15} strokeWidth={2} />;
}

function ModuleEventIcon({ event }: { event: NotificationEventItem }) {
  const k = `${event.module} ${event.key}`.toLowerCase();
  if (k.includes("finans") || k.includes("odeme") || k.includes("taksit") || k.includes("tahsilat")) {
    return <Wallet size={15} strokeWidth={2} />;
  }
  if (k.includes("odev")) return <BookOpen size={15} strokeWidth={2} />;
  if (k.includes("yoklama") || k.includes("devamsizlik") || k.includes("ozel_ders") || k.includes("akademik")) {
    return <CalendarCheck2 size={15} strokeWidth={2} />;
  }
  if (k.includes("sinav")) return <ClipboardCheck size={15} strokeWidth={2} />;
  if (k.includes("kayit") || k.includes("sozlesme")) return <FileSignature size={15} strokeWidth={2} />;
  if (k.includes("dogum") || k.includes("birthday")) return <Cake size={15} strokeWidth={2} />;
  if (k.includes("gorusme") || k.includes("sohbet")) return <MessageCircle size={15} strokeWidth={2} />;
  return <Bell size={15} strokeWidth={2} />;
}

const SEND_MODE_SHORT: Record<string, string> = {
  AUTO: "Otomatik",
  META_ONLY: "Meta şablonu",
  FREEFORM_ONLY: "Serbest mesaj",
  DISABLED: "Kapalı",
};

const SEND_MODE_HINT: Record<string, string> = {
  AUTO: "24 saatlik pencere açıkken serbest mesaj, kapalıyken onaylı Meta şablonu gönderilir.",
  META_ONLY: "Her zaman onaylı Meta şablonu gönderilir.",
  FREEFORM_ONLY: "Yalnızca 24 saatlik pencere açıkken serbest mesaj gönderilir.",
  DISABLED: "Bu bildirim hiç gönderilmez.",
};

const STATUS_FILTERS = [
  { key: "all", label: "Tümü" },
  { key: "bound", label: "Bağlı" },
  { key: "default", label: "Varsayılan" },
  { key: "warn", label: "Uyarı" },
  { key: "off", label: "Kapalı" },
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]["key"];

const EMPTY_EVENTS: NotificationEventItem[] = [];

const readActiveSubeId = (): number | null => {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem("3k_active_sube");
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const sameAccountOrWaba = (
  tpl: WhatsAppMetaTemplateItem,
  accountId: string,
  accounts: WhatsAppAccount[],
): boolean => {
  if (!accountId) return true;
  if (String(tpl.channel_config || "") === String(accountId)) return true;
  const selected = accounts.find((a) => String(a.id) === String(accountId));
  const selectedWaba = (selected?.waba_id || "").trim();
  if (!selectedWaba) return false;
  const tplWaba = (tpl.waba_id || "").trim();
  if (tplWaba && tplWaba === selectedWaba) return true;
  const tplAccount = accounts.find((a) => String(a.id) === String(tpl.channel_config || ""));
  return Boolean(tplAccount?.waba_id && tplAccount.waba_id.trim() === selectedWaba);
};

function moduleEventMatches(modKey: string, event: NotificationEventItem): boolean {
  const sep = modKey.indexOf(":");
  if (sep > 0) {
    return event.module === modKey.slice(0, sep) && event.group === modKey.slice(sep + 1);
  }
  return event.module === modKey && !event.group;
}

const slotHasCustomBinding = (slot: NotificationEventSlot): boolean =>
  Boolean(
    slot.binding &&
      (slot.binding.meta_template_id ||
        slot.binding.message_template_id ||
        (slot.binding.send_mode && slot.binding.send_mode !== "AUTO") ||
        slot.binding.is_active === false),
  );

const slotSendMode = (slot: NotificationEventSlot): NotificationSendMode =>
  (slot.binding?.send_mode || slot.resolved.send_mode || "AUTO") as NotificationSendMode;

interface EventStatus {
  bound: boolean;
  warn: boolean;
  off: boolean;
  inactive: boolean;
}

function eventStatus(event: NotificationEventItem): EventStatus {
  return {
    bound: event.slots.some(slotHasCustomBinding),
    warn: event.slots.some((slot) => (slot.resolved.warnings || []).length > 0),
    off: event.slots.some((slot) => slotSendMode(slot) === "DISABLED"),
    inactive: event.slots.some((slot) => slot.binding?.is_active === false),
  };
}

function slotKeyOf(eventKey: string, recipientType: string): string {
  return `${eventKey}:${recipientType}`;
}

/* ─────────────── Alıcı yöneticiler (kayıt sözleşmesi) ─────────────── */

function StaffRecipientsPanel({
  eventKey,
  subeId,
  hint,
  onError,
  onMessage,
}: {
  eventKey: string;
  subeId: number | null;
  hint?: string;
  onError: (msg: string | null) => void;
  onMessage: (msg: string | null) => void;
}) {
  const [items, setItems] = useState<NotificationStaffRecipientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqRef.current;
    setLoading(true);
    try {
      const data = await fetchNotificationStaffRecipients(eventKey, subeId);
      if (seq !== reqRef.current) return;
      setItems(data.items || []);
    } catch (err) {
      if (seq !== reqRef.current) return;
      onError(err instanceof Error ? err.message : "Yönetici listesi yüklenemedi.");
    } finally {
      if (seq === reqRef.current) setLoading(false);
    }
  }, [eventKey, subeId, onError]);

  useEffect(() => {
    void load();
    return () => {
      reqRef.current += 1;
    };
  }, [load]);

  const toggle = (id: number) => {
    setItems((prev) =>
      prev.map((row) => (row.id === id ? { ...row, selected: !row.selected } : row)),
    );
  };

  const save = async () => {
    setSaving(true);
    onError(null);
    try {
      const data = await saveNotificationStaffRecipients({
        event_key: eventKey,
        personel_ids: items.filter((row) => row.selected).map((row) => row.id),
        sube_id: subeId,
      });
      setItems(data.items || []);
      onMessage("Alıcı yöneticiler kaydedildi.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Alıcılar kaydedilemedi.");
    } finally {
      setSaving(false);
    }
  };

  const selectedCount = items.filter((row) => row.selected).length;

  return (
    <div className="ao-subpanel">
      <div className="ao-subpanel-head">
        <div>
          <strong>Alıcı yöneticiler</strong>
          <p className="ao-hint">
            {hint ||
              "İşaretlenen kurum / şube / eğitim yöneticilerine WhatsApp gider. Telefonu olmayanlar seçilse bile gönderilmez."}
          </p>
        </div>
        <span className="ao-pill is-ok">{selectedCount} seçili</span>
      </div>

      {loading ? (
        <div className="ao-staff-list">
          <div className="ts-skel-row" />
          <div className="ts-skel-row" />
        </div>
      ) : items.length === 0 ? (
        <p className="ao-hint">
          Bu kurumda kurum / şube / eğitim yöneticisi görevlendirmesi veya yönetici giriş hesabı
          olan personel yok.
        </p>
      ) : (
        <div className="ao-staff-list">
          {items.map((row) => (
            <label
              key={row.id}
              className={`ao-staff-row${!row.has_phone ? " is-disabled" : ""}${
                row.selected ? " is-selected" : ""
              }`}
            >
              <input type="checkbox" checked={row.selected} onChange={() => toggle(row.id)} />
              <span className="ao-staff-text">
                <strong>
                  {row.ad} {row.soyad}
                </strong>
                <span className="ao-staff-meta">
                  {row.rol}
                  {row.has_phone ? ` · ${row.telefon}` : " · telefon yok"}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}

      <div>
        <button
          type="button"
          className="ts-btn is-sm is-primary"
          disabled={saving || loading}
          onClick={() => void save()}
        >
          {saving ? "Kaydediliyor…" : "Alıcıları kaydet"}
        </button>
      </div>
    </div>
  );
}

function AutoSchedulePanel({
  eventKey,
  subeId,
  onError,
  onMessage,
}: {
  eventKey: string;
  subeId: number | null;
  onError: (msg: string | null) => void;
  onMessage: (msg: string | null) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [sendTime, setSendTime] = useState("18:00");
  const [reportKinds, setReportKinds] = useState<"ozet" | "detay" | "ikisi">("ozet");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqRef.current;
    setLoading(true);
    try {
      const data = await fetchNotificationSchedule(eventKey, subeId);
      if (seq !== reqRef.current) return;
      setEnabled(Boolean(data.is_enabled));
      setSendTime(data.send_time || "18:00");
      setReportKinds(data.report_kinds || "ozet");
    } catch (err) {
      if (seq !== reqRef.current) return;
      onError(err instanceof Error ? err.message : "Otomatik gönderim ayarı yüklenemedi.");
    } finally {
      if (seq === reqRef.current) setLoading(false);
    }
  }, [eventKey, subeId, onError]);

  useEffect(() => {
    void load();
    return () => {
      reqRef.current += 1;
    };
  }, [load]);

  const save = async () => {
    setSaving(true);
    onError(null);
    try {
      const data = await saveNotificationSchedule({
        event_key: eventKey,
        is_enabled: enabled,
        send_time: sendTime,
        report_kinds: reportKinds,
        sube_id: subeId,
      });
      setEnabled(Boolean(data.is_enabled));
      setSendTime(data.send_time || "18:00");
      setReportKinds(data.report_kinds || "ozet");
      const kindLabel =
        data.report_kinds === "detay"
          ? "detay rapor"
          : data.report_kinds === "ikisi"
            ? "özet ve detay"
            : "gün sonu raporu";
      onMessage(
        data.is_enabled
          ? `Otomatik ${kindLabel} gönderimi ${data.send_time} için açıldı. Seçilen raporun sayfasındaki manuel gönderim kapandı.`
          : "Otomatik gönderim kapatıldı. Sayfalardan elle gönderilebilir.",
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Otomatik gönderim kaydedilemedi.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ao-subpanel">
      <div className="ao-subpanel-head">
        <div>
          <strong>Otomatik gönderim zamanlaması</strong>
          <p className="ao-hint">
            Açıkken her gün bu saatte seçtiğiniz rapor gider. Seçilen raporun manuel WhatsApp gönderimi kapanır.
          </p>
        </div>
        <span className={`ao-pill${enabled ? " is-ok" : ""}`}>
          {enabled ? "Açık" : "Kapalı"}
        </span>
      </div>
      {loading ? (
        <div className="ts-skel-row" />
      ) : (
        <div className="ao-sched-row">
          <label className={`ao-staff-row${enabled ? " is-selected" : ""}`}>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(ev) => setEnabled(ev.target.checked)}
            />
            <span className="ao-staff-text">
              <strong>Her gün otomatik gönder</strong>
            </span>
          </label>
          <div style={{ minWidth: 190, flex: "1 1 190px" }}>
            <span className="ao-field-label" style={{ display: "block", marginBottom: 4 }}>Hangi rapor gitsin</span>
            <AuraSelect
              value={reportKinds}
              options={[
                { value: "ozet", label: "Gün Sonu Raporu" },
                { value: "detay", label: "Gün Sonu Detay Raporu" },
                { value: "ikisi", label: "İkisi de (ayrı mesajlar)" },
              ]}
              ariaLabel="Hangi rapor gitsin"
              disabled={!enabled}
              size="sm"
              onChange={(val) =>
                setReportKinds((val || "ozet") as "ozet" | "detay" | "ikisi")
              }
            />
          </div>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span className="ao-field-label">Gönderim saati</span>
            <input
              type="time"
              className="ao-time-input"
              value={sendTime}
              onChange={(ev) => setSendTime(ev.target.value || "18:00")}
              disabled={!enabled}
            />
          </label>
        </div>
      )}
      <div>
        <button
          type="button"
          className="ts-btn is-sm is-primary"
          disabled={saving || loading}
          onClick={() => void save()}
        >
          {saving ? "Kaydediliyor…" : "Zamanlamayı kaydet"}
        </button>
      </div>
    </div>
  );
}

/* ─────────────── Alıcı slotu (Veli / Öğrenci / Personel) ─────────────── */

interface SlotCardProps {
  event: NotificationEventItem;
  slot: NotificationEventSlot;
  sendModes: Array<{ value: NotificationSendMode; label: string }>;
  metaOptions: WhatsAppMetaTemplateItem[];
  lmsOptions: MessageTemplateItem[];
  boundMeta: WhatsAppMetaTemplateItem | null;
  busy: boolean;
  preview: NotificationPreviewResult | undefined;
  previewLoading: boolean;
  scopeAccountId: string;
  /** Portala göre şablon yönetimi yolları; koçta ilgili bağlantılar gizlenir. */
  paths: CommunicationPortalPaths;
  previewContext: Record<string, string>;
  copiedKey: string;
  onCopy: (text: string, key: string) => void;
  onPersist: (
    event: NotificationEventItem,
    slot: NotificationEventSlot,
    patch: Partial<{
      meta_template_id: string | null;
      message_template_id: string | null;
      send_mode: NotificationSendMode;
      is_active: boolean;
    }>,
  ) => void;
  onReset: (event: NotificationEventItem, slot: NotificationEventSlot) => void;
  onRefreshPreview: (event: NotificationEventItem, slot: NotificationEventSlot) => void;
}

function SlotCard({
  event,
  slot,
  sendModes,
  metaOptions,
  lmsOptions,
  boundMeta,
  busy,
  preview,
  previewLoading,
  scopeAccountId,
  paths,
  previewContext,
  copiedKey,
  onCopy,
  onPersist,
  onReset,
  onRefreshPreview,
}: SlotCardProps) {
  const [showExample, setShowExample] = useState(false);
  const fieldId = useId();

  const key = slotKeyOf(event.key, slot.recipient_type);
  const custom = slotHasCustomBinding(slot);
  const mode = slotSendMode(slot);
  const inactive = slot.binding?.is_active === false;
  const warnings = slot.resolved.warnings || [];

  const headerFilterHint = event.has_image
    ? "Yalnızca IMAGE başlıklı Meta şablonları listelenir."
    : event.has_document
      ? "Yalnızca DOCUMENT (PDF) başlıklı Meta şablonları listelenir."
      : "Yalnızca metin başlıklı (TEXT / başlıksız) Meta şablonları listelenir.";

  const createHref = (() => {
    if (!paths.metaTemplates) return null;
    return appendQuery(paths.metaTemplates, {
      event: event.key,
      recipient: slot.recipient_type,
      bind: "1",
      account: scopeAccountId || undefined,
    });
  })();

  // Seçili Meta gövdesi (PENDING dahil) — kullanıcı seçtiği metni görmeli.
  // Gönderim yolu yalnızca APPROVED kullanır; preview?.body o yüzden varsayılan/LMS olabilir.
  const selectedMetaBody = (
    boundMeta?.body_named ||
    slot.resolved.meta_template_body ||
    ""
  ).trim();
  const rawNamedBody = (
    selectedMetaBody ||
    slot.resolved.display_body ||
    slot.resolved.body ||
    slot.default_body ||
    ""
  ).trim();

  const previewBody = showExample
    ? selectedMetaBody || slot.meta_example_body || rawNamedBody
    : rawNamedBody;

  const metaPending =
    Boolean(boundMeta) && boundMeta!.status !== "APPROVED" && Boolean(selectedMetaBody);
  const metaBodyMissing = Boolean(boundMeta) && !selectedMetaBody;

  return (
    <div className={`ao-slot${inactive ? " is-inactive" : ""}`}>
      <div className="ao-slot-head">
        <div className="ao-slot-ident">
          <span className="ao-role-avatar" aria-hidden="true">
            <RecipientRoleIcon type={slot.recipient_type} />
          </span>
          <div>
            <div className="ao-slot-name">
              {RECIPIENT_LABELS[slot.recipient_type] || slot.recipient_type}
            </div>
            <div className="ao-slot-sub">{slot.resolved.source_label}</div>
          </div>
        </div>

        <div className="ao-slot-badges">
          <span className={`ao-pill${custom ? " is-ok" : ""}`}>
            {custom ? "Bu kapsamda tanımlı" : "Varsayılan"}
          </span>
          {inactive && <span className="ao-pill is-danger">Pasif</span>}
          {warnings.length > 0 && (
            <span className="ao-pill is-warn">{warnings.length} uyarı</span>
          )}
        </div>

        <div className="ao-slot-acts">
          {inactive && (
            <button
              type="button"
              className="ao-mini-btn"
              disabled={busy}
              onClick={() => onPersist(event, slot, { is_active: true })}
            >
              Aktifleştir
            </button>
          )}
          {createHref && (
            <Link className="ao-mini-btn" href={createHref}>
              Şablon oluştur
            </Link>
          )}
          {slot.binding && (
            <button
              type="button"
              className="ao-mini-btn is-danger"
              disabled={busy}
              onClick={() => onReset(event, slot)}
            >
              Varsayılana dön
            </button>
          )}
        </div>
      </div>

      <div>
        <span className="ao-field-label" style={{ display: "block", marginBottom: 6 }}>Gönderim modu</span>
        <div className="ao-seg" role="group" aria-label="Gönderim modu">
          {sendModes.map((item) => (
            <button
              key={item.value}
              type="button"
              className={mode === item.value ? "is-active" : ""}
              title={item.label}
              disabled={busy}
              onClick={() => onPersist(event, slot, { send_mode: item.value })}
            >
              {SEND_MODE_SHORT[item.value] || item.label}
            </button>
          ))}
        </div>
        <p className="ao-hint" style={{ marginTop: 6 }}>{SEND_MODE_HINT[mode] || ""}</p>
      </div>

      <div className="ao-slot-grid">
        <div className="ao-slot-fields">
          <div>
            <TemplateBindingSelect
              id={`${fieldId}-meta`}
              label="Meta şablonu"
              value={slot.binding?.meta_template_id || ""}
              emptyLabel={
                slot.resolved.meta_template_name
                  ? `Otomatik — ${slot.resolved.meta_template_name}`
                  : "Otomatik / yok"
              }
              eventGroup={eventTemplateGroup(event)}
              disabled={busy}
              hint={`${headerFilterHint} (${metaOptions.length} şablon)`}
              onChange={(id) => onPersist(event, slot, { meta_template_id: id || null })}
              options={metaOptions.map((tpl) => {
                const htype = headerTypeOf(tpl);
                const accountTag =
                  !scopeAccountId && tpl.channel_config_name
                    ? ` · ${tpl.channel_config_name}`
                    : "";
                const base = (event.meta_name_base || "").toLowerCase();
                return {
                  id: String(tpl.id),
                  name: tpl.name,
                  groupKey: tpl.template_group || "",
                  groupLabel: tpl.template_group_label || "",
                  status: tpl.status_label || tpl.status,
                  recommended: Boolean(base && (tpl.name || "").toLowerCase().includes(base)),
                  meta: [
                    htype && htype !== "NONE" ? `[${htype}]` : "",
                    `(${tpl.language})`,
                    tpl.status !== "APPROVED" ? `— ${tpl.status_label || tpl.status}` : "",
                    accountTag,
                  ].filter(Boolean).join(" "),
                };
              })}
            />
            {boundMeta && boundMeta.status !== "APPROVED" && (
              <p className="ao-warn-box" style={{ marginTop: 6 }}>
                Bu şablon Meta onayında değil ({boundMeta.status_label || boundMeta.status});
                pencere kapalıyken gönderilemez.
                {boundMeta.rejected_reason ? ` Red sebebi: ${boundMeta.rejected_reason}` : ""}
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 6 }}>
              <button
                type="button"
                className={`ao-copy-chip${copiedKey === `meta:${key}` ? " is-copied" : ""}`}
                onClick={() => onCopy(slot.suggested_meta_name, `meta:${key}`)}
                title="Önerilen Meta şablon adını kopyala"
              >
                {copiedKey === `meta:${key}` ? "Kopyalandı" : slot.suggested_meta_name}
              </button>
              {slot.binding?.meta_template_id && paths.metaTemplates && (
                <Link
                  className="ao-inline-link"
                  href={appendQuery(paths.metaTemplates, {
                    account: boundMeta?.channel_config || scopeAccountId || undefined,
                  })}
                >
                  Meta şablonlarda aç
                </Link>
              )}
            </div>
          </div>

          <div>
            <TemplateBindingSelect
              id={`${fieldId}-lms`}
              label="Mesaj şablonu (serbest mesaj)"
              value={slot.binding?.message_template_id || ""}
              emptyLabel={
                slot.resolved.message_template_name
                  ? `Otomatik — ${slot.resolved.message_template_name}`
                  : "Varsayılan metin"
              }
              eventGroup={eventTemplateGroup(event)}
              disabled={busy}
              hint="24 saatlik pencere açıkken bu metin serbest mesaj olarak gider."
              onChange={(id) => onPersist(event, slot, { message_template_id: id || null })}
              options={lmsOptions.map((tpl) => {
                const base = (event.meta_name_base || "").replace(/_/g, " ").toLowerCase();
                return {
                  id: String(tpl.id),
                  name: tpl.name,
                  groupKey: tpl.template_group || "",
                  groupLabel: tpl.template_group_label || "",
                  recommended: Boolean(base && tpl.name.toLowerCase().includes(base)),
                };
              })}
            />
            {slot.binding?.message_template_id && paths.templates && (
              <div style={{ marginTop: 4 }}>
                <Link className="ao-inline-link" href={paths.templates}>
                  Mesaj şablonlarda aç
                </Link>
              </div>
            )}
          </div>

          {warnings.map((warning) => (
            <div key={warning} className="ao-warn-box">
              {warning}
            </div>
          ))}
        </div>

        <div className="ao-preview">
          <div className="ao-preview-head">
            <div className="ao-seg" role="group" aria-label="Önizleme kaynağı">
              <button
                type="button"
                className={!showExample ? "is-active" : ""}
                style={{ height: 26, padding: "0 9px", fontSize: 11.5 }}
                onClick={() => setShowExample(false)}
              >
                Önizleme
              </button>
              <button
                type="button"
                className={showExample ? "is-active" : ""}
                style={{ height: 26, padding: "0 9px", fontSize: 11.5 }}
                onClick={() => setShowExample(true)}
                disabled={!boundMeta && !slot.meta_example_body}
              >
                Seçili Meta
              </button>
            </div>
            <button
              type="button"
              className="ao-mini-btn"
              style={{ height: 28, width: 28, padding: 0, justifyContent: "center" }}
              title="Önizlemeyi yenile"
              aria-label="Önizlemeyi yenile"
              disabled={busy || previewLoading}
              onClick={() => onRefreshPreview(event, slot)}
            >
              <RefreshCw size={13} strokeWidth={2.2} />
            </button>
          </div>

          <div className="ao-preview-body">
            <p className="ao-hint" style={{ marginBottom: 10 }}>
              {previewLoading && !preview
                ? "Önizleme yükleniyor…"
                : metaBodyMissing
                  ? "Seçili Meta şablonunun gövdesi boş. Meta Şablonlar’dan düzenleyin."
                  : metaPending && !showExample
                    ? `Onaylı değil (${boundMeta?.status_label || boundMeta?.status}); önizleme şablon metnini gösterir.`
                    : preview
                      ? [
                          preview.uses_meta
                            ? `Meta: ${preview.meta_template_name}`
                            : selectedMetaBody
                              ? "Şablon metni"
                              : "Serbest mesaj",
                          preview.source_label,
                          preview.would_send ? null : "kapalı",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : selectedMetaBody
                        ? "Seçili Meta şablon metni"
                        : "Önizleme alınamadı."}
            </p>

            <WhatsAppPreviewBubble text={resolvePreviewVariables(previewBody, previewContext)} />

            {(preview?.warnings || []).map((warning) => (
              <p key={warning} className="ao-warn-box" style={{ marginTop: 8 }}>
                {warning}
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Sayfa ─────────────── */

interface BildirimSablonlariClientProps {
  /** Sayfanın render edildiği kabuk — bağlantılar o portala göre üretilir. */
  portal?: InboxPortal;
}

export default function BildirimSablonlariClient({
  portal = "admin",
}: BildirimSablonlariClientProps = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const paths = useMemo(() => communicationPortalPaths(portal), [portal]);

  const [catalog, setCatalog] = useState<NotificationEventCatalog | null>(null);
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [metaTemplates, setMetaTemplates] = useState<WhatsAppMetaTemplateItem[]>([]);
  const [lmsTemplates, setLmsTemplates] = useState<MessageTemplateItem[]>([]);
  const [activeSubeId, setActiveSubeId] = useState<number | null>(null);

  const [scopeSube, setScopeSube] = useState(false);
  const [scopeAccountId, setScopeAccountId] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedEventKey, setSelectedEventKey] = useState("");
  const [urlEventApplied, setUrlEventApplied] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingSlot, setSavingSlot] = useState("");
  const [previewLoading, setPreviewLoading] = useState<Record<string, boolean>>({});
  const [seeding, setSeeding] = useState("");
  const [seedOpen, setSeedOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, NotificationPreviewResult>>({});
  const [copiedKey, setCopiedKey] = useState("");
  const [confirmState, setConfirmState] = useState<CommConfirmState | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");

  const seedRef = useRef<HTMLDivElement | null>(null);
  const catalogReqRef = useRef(0);
  const templateReqRef = useRef(0);
  const hubActionsSlot = useHubActionsSlot();
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewContext = useLivePreviewContext();

  useEffect(() => {
    setActiveSubeId(readActiveSubeId());
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const scopeSubeId = scopeSube ? activeSubeId : null;
  const scopeChannelConfigId = scopeAccountId || null;

  const loadCatalog = useCallback(async () => {
    const seq = ++catalogReqRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchNotificationEvents({
        sube_id: scopeSubeId,
        channel_config_id: scopeChannelConfigId,
      });
      if (seq !== catalogReqRef.current) return;
      setCatalog(data);
      setPreviews({});
      setModuleFilter((current) =>
        current && data.modules.some((m) => m.key === current) ? current : "",
      );
    } catch (err) {
      if (seq !== catalogReqRef.current) return;
      setError(err instanceof Error ? err.message : "Bildirim olayları yüklenemedi.");
    } finally {
      if (seq === catalogReqRef.current) setLoading(false);
    }
  }, [scopeSubeId, scopeChannelConfigId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const reloadTemplateLists = useCallback(async () => {
    const seq = ++templateReqRef.current;
    try {
      const [acc, meta, lms] = await Promise.all([
        fetchWhatsAppAccounts({ activeOnly: true }),
        // Bağlamada taslak/pending de seçilebilsin (gönderim yine APPROVED ister)
        fetchLocalMetaTemplates(),
        fetchTemplates(),
      ]);
      if (seq !== templateReqRef.current) return;
      setAccounts(acc.accounts || []);
      setMetaTemplates(meta.templates || []);
      setLmsTemplates((lms.templates || []).filter((t) => t.is_active));
    } catch {
      // şablon listeleri yüklenemezse ekran yine de çalışır
    }
  }, []);

  useEffect(() => {
    void reloadTemplateLists();
  }, [reloadTemplateLists]);

  const events = catalog?.events || EMPTY_EVENTS;
  const urlEventKey = (searchParams.get("event") || "").trim();

  // Katalog gelince seçimi geçerli tut (URL'den gelen olay varsa ona öncelik)
  useEffect(() => {
    if (!events.length) return;
    if (!urlEventApplied && urlEventKey) return;
    setSelectedEventKey((current) =>
      current && events.some((e) => e.key === current) ? current : events[0].key,
    );
  }, [events, urlEventApplied, urlEventKey]);

  // ?event=... derin bağlantısı
  useEffect(() => {
    if (!catalog || urlEventApplied) return;
    if (urlEventKey && catalog.events.some((e) => e.key === urlEventKey)) {
      setSelectedEventKey(urlEventKey);
    }
    setUrlEventApplied(true);
  }, [catalog, urlEventApplied, urlEventKey]);

  // Seçim değişince adres çubuğunu güncelle (paylaşılabilir bağlantı)
  useEffect(() => {
    if (!urlEventApplied || !selectedEventKey || urlEventKey === selectedEventKey) return;
    const qs = new URLSearchParams(searchParams.toString());
    qs.set("event", selectedEventKey);
    router.replace(`${pathname}?${qs.toString()}`, { scroll: false });
  }, [selectedEventKey, urlEventApplied, urlEventKey, searchParams, pathname, router]);

  const filteredEvents = useMemo(() => {
    const term = search.trim();
    return events.filter((event) => {
      if (moduleFilter && !moduleEventMatches(moduleFilter, event)) return false;

      if (statusFilter !== "all") {
        const status = eventStatus(event);
        if (statusFilter === "bound" && !status.bound) return false;
        if (statusFilter === "default" && status.bound) return false;
        if (statusFilter === "warn" && !status.warn) return false;
        if (statusFilter === "off" && !status.off && !status.inactive) return false;
      }

      if (!term) return true;
      const haystack = [
        event.label,
        event.key,
        event.description,
        event.module_label,
        event.group_label,
        event.meta_name_base,
      ]
        .filter(Boolean)
        .join(" ");
      return trIncludes(haystack, term);
    });
  }, [events, moduleFilter, statusFilter, search]);

  const railGroups = useMemo(() => {
    const modules = catalog?.modules || [];
    return modules
      .map((mod) => ({
        ...mod,
        items: filteredEvents.filter((event) => moduleEventMatches(mod.key, event)),
      }))
      .filter((group) => group.items.length > 0);
  }, [catalog, filteredEvents]);

  const stats = useMemo(() => {
    let bound = 0;
    let warn = 0;
    let off = 0;
    for (const event of events) {
      const status = eventStatus(event);
      if (status.bound) bound += 1;
      if (status.warn) warn += 1;
      if (status.off || status.inactive) off += 1;
    }
    return { total: events.length, bound, warn, off };
  }, [events]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.key === selectedEventKey) || null,
    [events, selectedEventKey],
  );

  const metaOptionsFor = useCallback(
    (event: NotificationEventItem, boundId?: string | null): WhatsAppMetaTemplateItem[] => {
      const scoped = scopeAccountId
        ? metaTemplates.filter((t) => sameAccountOrWaba(t, scopeAccountId, accounts))
        : metaTemplates;

      let required: string[];
      if (event.has_image) required = ["IMAGE"];
      else if (event.has_document) required = ["DOCUMENT"];
      // Serbest metin olaylarında medya başlıklı şablonları gizle —
      // yanlışlıkla DOCUMENT seçilmesin; yine de bağlı olanı göster.
      else required = ["NONE", "TEXT"];

      let list = scoped.filter((t) => required.includes(headerTypeOf(t)));

      // Bağlı şablon filtre dışında kaldıysa (eski header / başka hesap) yine de göster
      if (boundId) {
        const bound = metaTemplates.find((t) => String(t.id) === String(boundId));
        if (bound && !list.some((t) => String(t.id) === String(boundId))) {
          list = [bound, ...list];
        }
      }

      // İsim eşleşmesi: önerilen meta adları üste
      const base = (event.meta_name_base || "").toLowerCase();
      return [...list].sort((a, b) => {
        const aName = (a.name || "").toLowerCase();
        const bName = (b.name || "").toLowerCase();
        const aHit = base && aName.includes(base) ? 0 : 1;
        const bHit = base && bName.includes(base) ? 0 : 1;
        if (aHit !== bHit) return aHit - bHit;
        const aOk = a.status === "APPROVED" ? 0 : 1;
        const bOk = b.status === "APPROVED" ? 0 : 1;
        if (aOk !== bOk) return aOk - bOk;
        return a.name.localeCompare(b.name, "tr");
      });
    },
    [metaTemplates, scopeAccountId, accounts],
  );

  const lmsOptionsFor = useCallback(
    (event: NotificationEventItem) => {
      const base = event.meta_name_base || "";
      const rank = (name: string) => {
        const lower = name.toLowerCase();
        if (base && lower.includes(base.replace(/_/g, " "))) return 0;
        if (base && lower.includes(base.split("_")[0] || "")) return 1;
        return 2;
      };
      return [...lmsTemplates].sort((a, b) => {
        const diff = rank(a.name) - rank(b.name);
        return diff !== 0 ? diff : a.name.localeCompare(b.name, "tr");
      });
    },
    [lmsTemplates],
  );

  const persist = useCallback(
    async (
      event: NotificationEventItem,
      slot: NotificationEventSlot,
      patch: Partial<{
        meta_template_id: string | null;
        message_template_id: string | null;
        send_mode: NotificationSendMode;
        is_active: boolean;
      }>,
    ) => {
      const key = slotKeyOf(event.key, slot.recipient_type);
      setSavingSlot(key);
      setError(null);
      setMessage(null);
      const next = {
        meta_template_id: slot.binding?.meta_template_id ?? null,
        message_template_id: slot.binding?.message_template_id ?? null,
        send_mode: (slot.binding?.send_mode ?? "AUTO") as NotificationSendMode,
        is_active: slot.binding?.is_active ?? true,
        ...patch,
      };
      // Boş + AUTO → özel tanımı sil (null binding satırı bırakma)
      const isEmptyDefault =
        !next.meta_template_id &&
        !next.message_template_id &&
        (next.send_mode === "AUTO" || !next.send_mode) &&
        next.is_active !== false;

      try {
        if (isEmptyDefault && slot.binding) {
          await deleteNotificationBinding({
            event_key: event.key,
            recipient_type: slot.recipient_type,
            sube_id: scopeSubeId,
            channel_config_id: scopeChannelConfigId,
          });
          setMessage(
            `${event.label} — ${RECIPIENT_LABELS[slot.recipient_type]} varsayılana döndü.`,
          );
          notifyCommunicationTemplateUsageChanged();
        } else if (isEmptyDefault && !slot.binding) {
          setMessage("Zaten varsayılan ayar kullanılıyor.");
        } else {
          await saveNotificationBinding({
            event_key: event.key,
            recipient_type: slot.recipient_type,
            sube_id: scopeSubeId,
            channel_config_id: scopeChannelConfigId,
            ...next,
          });
          setMessage(`${event.label} — ${RECIPIENT_LABELS[slot.recipient_type]} güncellendi.`);
          notifyCommunicationTemplateUsageChanged();
        }
        await loadCatalog();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Eşleme kaydedilemedi.");
      } finally {
        setSavingSlot("");
      }
    },
    [scopeSubeId, scopeChannelConfigId, loadCatalog],
  );

  const resetSlot = useCallback(
    async (event: NotificationEventItem, slot: NotificationEventSlot) => {
      const key = slotKeyOf(event.key, slot.recipient_type);
      setSavingSlot(key);
      setError(null);
      setMessage(null);
      try {
        await deleteNotificationBinding({
          event_key: event.key,
          recipient_type: slot.recipient_type,
          sube_id: scopeSubeId,
          channel_config_id: scopeChannelConfigId,
        });
        setMessage(`${event.label} — ${RECIPIENT_LABELS[slot.recipient_type]} varsayılana döndü.`);
        notifyCommunicationTemplateUsageChanged();
        await loadCatalog();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Eşleme silinemedi.");
      } finally {
        setSavingSlot("");
      }
    },
    [scopeSubeId, scopeChannelConfigId, loadCatalog],
  );

  const loadPreview = useCallback(
    async (event: NotificationEventItem, slot: NotificationEventSlot) => {
      const key = slotKeyOf(event.key, slot.recipient_type);
      setPreviewLoading((prev) => ({ ...prev, [key]: true }));
      try {
        const result = await previewNotificationBinding({
          event_key: event.key,
          recipient_type: slot.recipient_type,
          sube_id: scopeSubeId,
          channel_config_id: scopeChannelConfigId,
          context: previewContext,
        });
        setPreviews((prev) => ({ ...prev, [key]: result }));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Önizleme alınamadı.");
      } finally {
        setPreviewLoading((prev) => ({ ...prev, [key]: false }));
      }
    },
    [scopeSubeId, scopeChannelConfigId, previewContext],
  );

  // Seçili olayın slotları için paralel otomatik önizleme
  useEffect(() => {
    if (!selectedEvent) return;
    let cancelled = false;
    void Promise.all(
      selectedEvent.slots.map(async (slot) => {
        if (cancelled) return;
        await loadPreview(selectedEvent, slot);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [selectedEvent, loadPreview]);

  useEffect(() => {
    if (!seedOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (seedRef.current && !seedRef.current.contains(ev.target as Node)) setSeedOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setSeedOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [seedOpen]);

  const copyText = useCallback((text: string, key: string) => {
    if (!text) return;
    const done = () => {
      setCopiedKey(key);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedKey(""), 1400);
    };
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => undefined);
    }
  }, []);

  const scopeLabel =
    scopeSube && activeSubeId
      ? scopeAccountId
        ? "Şube + WhatsApp hesabı"
        : "Şube"
      : scopeAccountId
        ? "WhatsApp hesabı"
        : "Kurum varsayılanı";

  const runSeed = useCallback(
    async (
      kind: "academic" | "kutuphane" | "sinif_yoklama" | "kayit" | "ozel_ders" | "sinav",
      confirmText: string,
      fallbackInfo: string,
      failText: string,
      focusEventKey: string,
      seedFn: (payload: {
        channel_config_id: string;
        sube_id: number | null;
        bind: boolean;
      }) => Promise<{ info?: string; next_steps?: string[]; errors?: string[] }>,
    ) => {
      const accountId = scopeAccountId || accounts.find((a) => a.is_default)?.id || accounts[0]?.id || "";
      if (!accountId) {
        setError("WhatsApp hesabı seçin (veya en az bir aktif hesap tanımlayın).");
        return;
      }
      setSeedOpen(false);
      setConfirmState({
        title: "Hazır taslakları oluştur",
        description: confirmText,
        confirmLabel: "Oluştur",
        onConfirm: async () => {
          setSeeding(kind);
          setError(null);
          setMessage(null);
          try {
            const res = await seedFn({
              channel_config_id: accountId,
              sube_id: scopeSube ? activeSubeId : null,
              bind: true,
            });
            const errText = (res.errors || []).length ? ` Hatalar: ${(res.errors || []).join("; ")}` : "";
            setMessage(
              (res.info || fallbackInfo) +
                (res.next_steps?.length ? ` → ${res.next_steps[0]}` : "") +
                errText,
            );
            notifyCommunicationTemplateUsageChanged();
            await Promise.all([loadCatalog(), reloadTemplateLists()]);
            setModuleFilter("");
            setStatusFilter("all");
            setSearch("");
            setSelectedEventKey(focusEventKey);
            if (!scopeAccountId) setScopeAccountId(accountId);
          } catch (err) {
            setError(err instanceof Error ? err.message : failText);
          } finally {
            setSeeding("");
          }
        },
      });
    },
    [scopeAccountId, accounts, scopeSube, activeSubeId, loadCatalog, reloadTemplateLists],
  );

  const handleSeedAcademicSchedule = () =>
    runSeed(
      "academic",
      "Sınıf Programı ve Öğretmen Programı taslakları oluşturulsun mu?\n\n" +
        "• Sınıf Programı — Veli (sinif_programi_veli, DOCUMENT)\n" +
        "• Sınıf Programı — Öğrenci (sinif_programi_ogrenci, DOCUMENT)\n" +
        "• Öğretmen Programı (ogretmen_programi_personel, DOCUMENT)\n\n" +
        "Mesaj şablonları + Meta DRAFT üretilir ve Bildirim Şablonları’na bağlanır. " +
        "Metinleri daha sonra buradan değiştirebilirsiniz. Örnek PDF yükleyip " +
        "Meta onayına göndermeniz gerekir.",
      "Sınıf / Öğretmen Programı taslakları hazır.",
      "Sınıf / Öğretmen Programı taslakları oluşturulamadı.",
      "akademik.sinif_programi",
      seedAcademicScheduleTemplates,
    );

  const handleSeedKutuphaneYoklama = () =>
    runSeed(
      "kutuphane",
      "Kütüphane yoklama taslakları oluşturulsun mu?\n\n" +
        "• yoklama_gelmedi_veli / yoklama_gec_veli / yoklama_cikis_veli\n\n" +
        "Onaylı şablonlara dokunulmaz. Eksik olanlar Meta DRAFT olarak eklenir " +
        "ve Yoklama → Kütüphane olaylarına bağlanır.",
      "Kütüphane yoklama taslakları hazır.",
      "Kütüphane yoklama taslakları oluşturulamadı.",
      "yoklama.gelmedi",
      seedKutuphaneYoklamaTemplates,
    );

  const handleSeedSinifYoklama = () =>
    runSeed(
      "sinif_yoklama",
      "Sınıf yoklama taslakları oluşturulsun mu?\n\n" +
        "• sinif_yoklama_gelmedi_veli / _ogrenci\n" +
        "• sinif_yoklama_gec_veli / _ogrenci\n\n" +
        "Onaylı şablonlara dokunulmaz. Eksik olanlar Meta DRAFT olarak eklenir " +
        "ve Yoklama → Sınıf olaylarına bağlanır. Geç şablonunda {{saat}} geç gelme saatidir.",
      "Sınıf yoklama taslakları hazır.",
      "Sınıf yoklama taslakları oluşturulamadı.",
      "sinif.yoklama.gelmedi",
      seedSinifYoklamaTemplates,
    );

  const handleSeedKayitSozlesme = () =>
    runSeed(
      "kayit",
      "Kayıt sözleşmesi taslağı oluşturulsun mu?\n\n" +
        "• ogrenci_kayit_sozlesme_personel (metin)\n\n" +
        "Mesaj şablonu + Meta DRAFT üretilir ve bu olayın Personel " +
        "slotuna bağlanır. Meta’ya gönderip onaylatmanız gerekir.",
      "Kayıt sözleşmesi taslağı hazır.",
      "Kayıt sözleşmesi taslağı oluşturulamadı.",
      "ogrenci.kayit_sozlesme",
      seedKayitSozlesmeTemplates,
    );

  const handleSeedSinav = () =>
    runSeed(
      "sinav",
      "Ölçme / sınav taslakları oluşturulsun mu?\n\n" +
        "• Sınav sonucu (veli)\n" +
        "• Sınav bilgilendirmesi (veli / öğrenci)\n" +
        "• Sınav yoklama (veli / öğrenci)\n" +
        "• Sınav karnesi PDF (veli / öğrenci)\n" +
        "• Sınav cevap anahtarı PDF (veli / öğrenci)\n\n" +
        "Mesaj şablonları + Meta DRAFT üretilir ve Sınav olaylarına bağlanır. " +
        "Karne ve cevap anahtarı için örnek PDF yükleyip Meta onayına göndermeniz gerekir.",
      "Ölçme / sınav taslakları hazır.",
      "Ölçme / sınav taslakları oluşturulamadı.",
      "sinav.hatirlatma",
      seedSinavTemplates,
    );

  const handleSeedOzelDers = () =>
    runSeed(
      "ozel_ders",
      "Özel ders taslakları oluşturulsun mu?\n\n" +
        "• ozel_ders_ogretmen_gelmedi_veli\n" +
        "• ozel_ders_ogrenci_gelmedi_veli\n" +
        "• ozel_ders_ogrenci_gelmedi_telafi_veli\n" +
        "• ozel_ders_iptal_veli\n" +
        "• ozel_ders_telafi_veli\n" +
        "• ozel_ders_islendi_veli\n\n" +
        "Mesaj şablonları + Meta DRAFT üretilir ve Özel Ders olaylarına bağlanır. " +
        "Onaylı şablonlara dokunulmaz.",
      "Özel ders taslakları hazır.",
      "Özel ders taslakları oluşturulamadı.",
      "ozel_ders.iptal",
      seedOzelDersTemplates,
    );

  const seedItems = [
    {
      kind: "academic",
      title: "Sınıf / Öğretmen Programı",
      desc: "Veli, öğrenci ve öğretmen PDF WhatsApp şablonları — sonra buradan düzenlenir",
      run: handleSeedAcademicSchedule,
    },
    {
      kind: "kutuphane",
      title: "Kütüphane yoklama taslakları",
      desc: "Gelmedi / geç kalma / çıkış Meta şablonları",
      run: handleSeedKutuphaneYoklama,
    },
    {
      kind: "sinif_yoklama",
      title: "Sınıf yoklama taslakları",
      desc: "Gelmedi / geç kalma — veli ve öğrenci Meta şablonları",
      run: handleSeedSinifYoklama,
    },
    {
      kind: "sinav",
      title: "Ölçme / sınav taslakları",
      desc: "Sonuç, salon/sıra, yoklama, karne ve cevap anahtarı",
      run: handleSeedSinav,
    },
    {
      kind: "ozel_ders",
      title: "Özel ders taslakları",
      desc: "Öğretmen/öğrenci gelmedi, telafi, iptal, işlendi",
      run: handleSeedOzelDers,
    },
    {
      kind: "kayit",
      title: "Kayıt sözleşmesi taslağı",
      desc: "Sözleşme aktif bildirimi için yönetici şablonu",
      run: handleSeedKayitSozlesme,
    },
  ];

  const hubSeedMenu = (
    <div className="ts-menu" ref={seedRef}>
      <button
        type="button"
        className="ts-btn"
        aria-expanded={seedOpen}
        disabled={accounts.length === 0 || Boolean(seeding)}
        onClick={() => setSeedOpen((v) => !v)}
      >
        <span>{seeding ? "Oluşturuluyor…" : "Hazır taslaklar"}</span>
      </button>
      {seedOpen && (
        <div className="ts-menu-panel" role="menu">
          <div className="ts-menu-label">Hazır Taslak Paketleri</div>
          {seedItems.map((item) => (
            <button
              key={item.kind}
              type="button"
              className="ts-menu-item"
              role="menuitem"
              disabled={Boolean(seeding)}
              onClick={() => void item.run()}
            >
              <strong>{item.title}</strong>
              <span>{item.desc}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <CommunicationPageShell
      title="Otomatik Bildirimler"
      icon={<Link2 size={20} strokeWidth={2} />}
      className="ao-root"
      breadcrumbs={[
        {
          label:
            portal === "coach" ? "Koç Paneli" : portal === "muhasebe" ? "WhatsApp" : "İletişim",
          href: paths.home,
        },
        { label: "Otomatik Bildirimler" },
      ]}
      actions={
        hubActionsSlot ? undefined : (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {hubSeedMenu}
            {paths.templates && (
              <Link className="ts-btn is-sm" href={paths.templates}>
                Mesaj Şablonları
              </Link>
            )}
            {paths.metaTemplates && (
              <Link className="ts-btn is-sm" href={paths.metaTemplates}>
                Meta Şablonları
              </Link>
            )}
          </div>
        )
      }
      maxWidth="full"
    >
      {hubActionsSlot ? createPortal(hubSeedMenu, hubActionsSlot) : null}
      {(error || message) && (
        <div className="ao-alerts">
          {error && (
            <div className="ao-alert is-danger" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="ao-alert-x"
                aria-label="Kapat"
                onClick={() => setError(null)}
              >
                <X size={15} />
              </button>
            </div>
          )}
          {message && (
            <div className="ao-alert is-success" role="status">
              <span>{message}</span>
              <button
                type="button"
                className="ao-alert-x"
                aria-label="Kapat"
                onClick={() => setMessage(null)}
              >
                <X size={15} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Compact Command Strip: Scope + Account + Clickable Inline KPIs */}
      <div className="ao-command">
        <div className="ao-scope-group">
          <div className="ao-seg" role="group" aria-label="Kapsam">
            <button
              type="button"
              className={!scopeSube ? "is-active" : ""}
              onClick={() => setScopeSube(false)}
            >
              Kurum
            </button>
            <button
              type="button"
              className={scopeSube ? "is-active" : ""}
              disabled={!activeSubeId}
              title={activeSubeId ? "Aktif şube" : "Aktif şube seçili değil"}
              onClick={() => setScopeSube(true)}
            >
              Şube
            </button>
          </div>

          <div className="ao-account-select">
            <AuraSelect
              value={scopeAccountId}
              options={[
                { value: "", label: "Tüm hesaplar" },
                ...accounts.map((acc) => ({ value: acc.id, label: acc.name })),
              ]}
              ariaLabel="WhatsApp hesabı"
              size="sm"
              onChange={setScopeAccountId}
            />
          </div>
          <span className="ao-pill">{scopeLabel}</span>
        </div>

        <div className="ao-kpis" role="group" aria-label="Bildirim özet filtresi">
          <button
            type="button"
            className={`ao-kpi${statusFilter === "all" ? " is-active" : ""}`}
            onClick={() => setStatusFilter("all")}
          >
            <strong>{stats.total}</strong>
            <span>Olay</span>
          </button>
          <button
            type="button"
            className={`ao-kpi is-ok${statusFilter === "bound" ? " is-active" : ""}`}
            onClick={() => setStatusFilter(statusFilter === "bound" ? "all" : "bound")}
          >
            <strong>{stats.bound}</strong>
            <span>Bağlı</span>
          </button>
          <button
            type="button"
            className={`ao-kpi is-warn${statusFilter === "warn" ? " is-active" : ""}`}
            onClick={() => setStatusFilter(statusFilter === "warn" ? "all" : "warn")}
          >
            <strong>{stats.warn}</strong>
            <span>Uyarı</span>
          </button>
          <button
            type="button"
            className={`ao-kpi is-off${statusFilter === "off" ? " is-active" : ""}`}
            onClick={() => setStatusFilter(statusFilter === "off" ? "all" : "off")}
          >
            <strong>{stats.off}</strong>
            <span>Kapalı</span>
          </button>
        </div>
      </div>

      {/* Clean Search & Module Filter Bar */}
      <div className="ao-filterbar">
        <div className="ao-search">
          <span className="ao-search-icon" aria-hidden="true">
            <Search size={15} strokeWidth={2} />
          </span>
          <input
            type="search"
            aria-label="Olay adı, anahtar veya açıklama ara"
            value={search}
            placeholder="Olay adı, anahtar veya açıklama ara…"
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearch("");
            }}
          />
        </div>
        <div className="ao-module-select">
          <AuraSelect
            value={moduleFilter}
            options={[
              { value: "", label: "Tüm modüller" },
              ...(catalog?.modules || []).map((mod) => ({ value: mod.key, label: mod.label })),
            ]}
            ariaLabel="Modül filtresi"
            size="sm"
            onChange={setModuleFilter}
          />
        </div>
        {(search || moduleFilter || statusFilter !== "all") && (
          <button
            type="button"
            className="ao-clear-btn"
            onClick={() => {
              setSearch("");
              setModuleFilter("");
              setStatusFilter("all");
            }}
          >
            Temizle
          </button>
        )}
      </div>

      {loading && !catalog ? (
        <div className="ao-workspace" data-mobile-view="list">
          <aside className="ao-list-panel">
            <div className="ao-list-body">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="ts-skel-row" />
              ))}
            </div>
          </aside>
          <section className="ao-detail">
            <div className="ao-card ao-hero">
              <div className="ts-skel-row" style={{ height: 32, width: "45%" }} />
              <div className="ts-skel-row" style={{ height: 140 }} />
            </div>
          </section>
        </div>
      ) : (
        <div className="ao-workspace" data-mobile-view={mobileView}>
          <aside className="ao-list-panel">
            <div className="ao-list-head">
              <span>Bildirim Olayları</span>
              <span>{filteredEvents.length} / {stats.total}</span>
            </div>
            <div className="ao-list-body">
              {railGroups.length === 0 ? (
                <div style={{ padding: "24px 12px", textAlign: "center" }}>
                  <p className="ao-hint" style={{ marginBottom: 8 }}>Filtreye uyan bildirim olayı yok.</p>
                  <button
                    type="button"
                    className="ao-inline-link"
                    onClick={() => {
                      setSearch("");
                      setStatusFilter("all");
                      setModuleFilter("");
                    }}
                  >
                    Filtreleri temizle
                  </button>
                </div>
              ) : (
                railGroups.map((group) => (
                  <div key={group.key}>
                    <div className="ao-group-title">{group.label}</div>
                    {group.items.map((event) => {
                      const status = eventStatus(event);
                      const dotClass = status.off || status.inactive
                        ? "is-off"
                        : status.warn
                          ? "is-warn"
                          : status.bound
                            ? "is-bound"
                            : "";
                      return (
                        <button
                          key={event.key}
                          type="button"
                          className={`ao-rule${
                            selectedEventKey === event.key ? " is-active" : ""
                          }`}
                          onClick={() => {
                            setSelectedEventKey(event.key);
                            setMobileView("detail");
                          }}
                        >
                          <span className="ao-rule-icon" aria-hidden="true">
                            <ModuleEventIcon event={event} />
                          </span>
                          <span className="ao-rule-text">
                            <span className="ao-rule-label">{event.label}</span>
                            <span className="ao-rule-meta">
                              <span className={`ao-status-dot ${dotClass}`} aria-hidden="true" />
                              <span>
                                {event.slots
                                  .map((s) => RECIPIENT_LABELS[s.recipient_type] || s.recipient_type)
                                  .join(" · ")}
                              </span>
                            </span>
                          </span>
                          {event.has_document && <span className="ao-media-tag">PDF</span>}
                          {event.has_image && <span className="ao-media-tag is-img">IMG</span>}
                          <ChevronRight size={14} strokeWidth={2} style={{ opacity: 0.45, flexShrink: 0 }} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </aside>

          <section className="ao-detail">
            <button
              type="button"
              className="ao-back-bar"
              onClick={() => setMobileView("list")}
            >
              <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
              <span>Tüm olaylar</span>
            </button>

            {!selectedEvent ? (
              <div className="ao-card ao-hero" style={{ alignItems: "center", textAlign: "center", padding: "48px 24px" }}>
                <span className="ao-hero-icon" aria-hidden="true">
                  <Bell size={20} strokeWidth={2} />
                </span>
                <strong style={{ fontSize: 15 }}>Bildirim olayı seçin</strong>
                <p className="ao-hint">
                  Soldaki listeden bir olay seçerek Meta / Mesaj şablon eşlemesini düzenleyin.
                </p>
              </div>
            ) : (
              <>
                <div className="ao-card">
                  <header className="ao-hero">
                    <div className="ao-hero-top">
                      <div className="ao-hero-title-wrap">
                        <span className="ao-hero-icon" aria-hidden="true">
                          <ModuleEventIcon event={selectedEvent} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <span className="ao-hero-crumb">
                            {selectedEvent.module_label}
                            {selectedEvent.group_label ? ` · ${selectedEvent.group_label}` : ""}
                          </span>
                          <h2 className="ao-hero-title">{selectedEvent.label}</h2>
                          {selectedEvent.description && (
                            <p className="ao-hero-desc">{selectedEvent.description}</p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`ao-copy-chip${copiedKey === `key:${selectedEvent.key}` ? " is-copied" : ""}`}
                        title="Olay anahtarını kopyala"
                        onClick={() => copyText(selectedEvent.key, `key:${selectedEvent.key}`)}
                      >
                        {copiedKey === `key:${selectedEvent.key}` ? (
                          <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                        ) : (
                          <Copy size={12} strokeWidth={2} aria-hidden="true" />
                        )}
                        <span>{selectedEvent.key}</span>
                      </button>
                    </div>

                    <div className="ao-slot-badges">
                      {selectedEvent.has_document && <span className="ao-pill">PDF ekli</span>}
                      {selectedEvent.has_image && <span className="ao-pill">Görsel ekli</span>}
                      {selectedEvent.opt_in_category && (
                        <span className="ao-pill">
                          İzin: {selectedEvent.opt_in_category}
                        </span>
                      )}
                      <span className="ao-pill">
                        {selectedEvent.slots.length} alıcı rolü
                      </span>
                    </div>

                    {selectedEvent.variables.length > 0 && (
                      <div className="ao-vars">
                        <span className="ao-vars-label">Değişkenler:</span>
                        {selectedEvent.variables.map((variable) => {
                          const token = `{{${variable}}}`;
                          const ck = `var:${selectedEvent.key}:${variable}`;
                          return (
                            <button
                              key={variable}
                              type="button"
                              className={`ao-var${copiedKey === ck ? " is-copied" : ""}`}
                              title="Tıklayınca kopyalanır"
                              onClick={() => copyText(token, ck)}
                            >
                              {copiedKey === ck ? "✓ kopyalandı" : token}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </header>

                  {(selectedEvent.key === "ogrenci.kayit_sozlesme" ||
                    selectedEvent.key === "finans.gun_sonu") && (
                    <StaffRecipientsPanel
                      key={`staff-${selectedEvent.key}-${scopeSubeId ?? "all"}`}
                      eventKey={selectedEvent.key}
                      subeId={scopeSubeId}
                      hint={
                        selectedEvent.key === "finans.gun_sonu"
                          ? "Özet sayfasından gün sonu, detay sayfasından detay PDF’i gider. Otomatik ayarda hangisinin gideceğini seçin."
                          : "Sözleşme aktif edilince işaretlenen yöneticilere WhatsApp gider. Telefonu olmayanlar gönderilmez."
                      }
                      onError={setError}
                      onMessage={setMessage}
                    />
                  )}
                  {selectedEvent.key === "finans.gun_sonu" && portal !== "coach" && (
                    <AutoSchedulePanel
                      key={`schedule-${selectedEvent.key}-${scopeSubeId ?? "all"}`}
                      eventKey={selectedEvent.key}
                      subeId={scopeSubeId}
                      onError={setError}
                      onMessage={setMessage}
                    />
                  )}
                </div>

                <div className="ao-card">
                  {selectedEvent.slots.map((slot) => {
                    const key = slotKeyOf(selectedEvent.key, slot.recipient_type);
                    return (
                      <SlotCard
                        key={key}
                        event={selectedEvent}
                        slot={slot}
                        sendModes={catalog?.send_modes || []}
                        metaOptions={metaOptionsFor(
                          selectedEvent,
                          slot.binding?.meta_template_id,
                        )}
                        lmsOptions={lmsOptionsFor(selectedEvent)}
                        boundMeta={
                          slot.binding?.meta_template_id
                            ? metaTemplates.find(
                                (t) => String(t.id) === String(slot.binding?.meta_template_id),
                              ) || null
                            : null
                        }
                        busy={savingSlot === key}
                        preview={previews[key]}
                        previewLoading={Boolean(previewLoading[key])}
                        scopeAccountId={scopeAccountId}
                        paths={paths}
                        previewContext={previewContext}
                        copiedKey={copiedKey}
                        onCopy={copyText}
                        onPersist={persist}
                        onReset={resetSlot}
                        onRefreshPreview={loadPreview}
                      />
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}
      <CommConfirmDialog
        state={confirmState}
        busy={Boolean(seeding)}
        onClose={() => setConfirmState(null)}
      />
    </CommunicationPageShell>
  );
}
