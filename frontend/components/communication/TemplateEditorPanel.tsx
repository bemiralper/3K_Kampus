"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Info,
  LayoutTemplate,
  Link2,
  MessageSquareText,
  Tag,
  Trash2,
  Wrench,
  Zap,
} from "lucide-react";
import { dedupeUsageLabels } from "./TemplatePreviewText";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import MessageComposer from "./MessageComposer";
import TemplateVariablePanel from "./TemplateVariablePanel";
import { useTextareaInsert } from "./useTextareaInsert";
import {
  createComposerState,
  plainTextFromComposer,
  ComposerState,
  hasVisibleWhatsAppText,
  parseWhatsAppText,
  resolvePreviewVariables,
} from "./composer-utils";
import { trIncludes, trFold } from "@/lib/text-format";
import { useLivePreviewContext } from "./useLivePreviewContext";
import {
  accountLabel,
  fetchLocalMetaTemplates,
  fetchWhatsAppAccounts,
  MessageTemplateItem,
  NotificationEventCatalog,
  TEMPLATE_AUDIENCE_LABELS,
  TemplateCategoryItem,
  WhatsAppAccount,
  WhatsAppMetaTemplateItem,
} from "@/lib/communication-api";
import NotificationEventPicker from "./NotificationEventPicker";
import type { EventSlotSelection } from "./notification-event-utils";
import { catalogTemplateGroups, RECIPIENT_LABELS } from "./notification-event-utils";

export interface TemplateEditorForm {
  name: string;
  body: string;
  /** Uygulama şablonu: Yok | Metin (Meta ile aynı) */
  header_type?: "NONE" | "TEXT";
  header_text?: string;
  footer_text?: string;
  category: string;
  audience_scope: string;
  odev_pdf_role?: string;
  /** Meta karşılığı — 24 saatlik pencere kapalıyken bu şablon kullanılır */
  meta_template_id?: string;
  /** Yeni kayıtta aynı metinli Meta taslağı da oluştur */
  also_create_meta_template?: boolean;
  meta_channel_config_id?: string;
  meta_template_name?: string;
  template_group?: string;
  bind_event_key?: string;
  bind_recipient?: string;
  bind_on_save?: boolean;
}

export const ODEV_PDF_ROLE_OPTIONS = [
  { value: "", label: "Otomasyon kullanmaz" },
  { value: "plan_veli", label: "Ödev planı PDF — Veli WhatsApp (aktif)" },
  { value: "plan_ogrenci", label: "Ödev planı PDF — Öğrenci WhatsApp (aktif)" },
  { value: "report_veli", label: "Ödev kontrol raporu PDF — Veli WhatsApp (aktif)" },
  { value: "report_ogrenci", label: "Ödev kontrol raporu PDF — Öğrenci WhatsApp (aktif)" },
] as const;

/** Meta şablon adı önerisi (küçük_harf_altçizgi). */
export function suggestMetaTemplateName(value: string): string {
  const tr: Record<string, string> = {
    ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u",
    Ç: "c", Ğ: "g", İ: "i", I: "i", Ö: "o", Ş: "s", Ü: "u",
  };
  let text = (value || "").replace(/[çğışöüÇĞİIÖŞÜ]/g, (ch) => tr[ch] || ch);
  text = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  text = text.toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]+/g, "");
  text = text.replace(/_+/g, "_").replace(/^_|_$/g, "");
  return text.slice(0, 512);
}

interface TemplateEditorPanelProps {
  editing: MessageTemplateItem | null;
  form: TemplateEditorForm;
  categories: TemplateCategoryItem[];
  saving: boolean;
  onChange: (form: TemplateEditorForm) => void;
  onComposerChange: (state: ComposerState) => void;
  composerState: ComposerState;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  onDelete?: () => void;
  audienceOptions?: [string, string][];
  eventCatalog?: NotificationEventCatalog | null;
  /** Tek kolonlu ekranlarda form / önizleme sekmesi */
  pane?: "edit" | "preview";
  onPaneChange?: (pane: "edit" | "preview") => void;
}

export default function TemplateEditorPanel({
  editing,
  form,
  categories,
  saving,
  onChange,
  onComposerChange,
  composerState,
  onSubmit,
  onCancel,
  onDelete,
  audienceOptions,
  eventCatalog,
  pane = "edit",
  onPaneChange,
}: TemplateEditorPanelProps) {
  const audienceChoices = audienceOptions ?? Object.entries(TEMPLATE_AUDIENCE_LABELS);
  const activeCategories = useMemo(
    () => categories.filter((c) => c.is_active),
    [categories],
  );

  const [metaTemplates, setMetaTemplates] = useState<WhatsAppMetaTemplateItem[]>([]);
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [metaNameTouched, setMetaNameTouched] = useState(false);
  const metaFetchSeq = useRef(0);

  useEffect(() => {
    let active = true;
    fetchWhatsAppAccounts({ activeOnly: true })
      .then((res) => { if (active) setAccounts(res.accounts || []); })
      .catch(() => { if (active) setAccounts([]); });
    return () => { active = false; };
  }, []);

  // Meta karşılığı listesi — şablon adına göre dinamik arama
  useEffect(() => {
    const q = suggestMetaTemplateName(form.name);
    const seq = ++metaFetchSeq.current;
    const timer = window.setTimeout(() => {
      fetchLocalMetaTemplates({
        approved_only: true,
        search: q || undefined,
      })
        .then((res) => {
          if (seq !== metaFetchSeq.current) return;
          setMetaTemplates(res.templates || []);
        })
        .catch(() => {
          if (seq !== metaFetchSeq.current) return;
          setMetaTemplates([]);
        });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [form.name]);

  // "Aynı metinle Meta taslağı" açıksa adı şablon adından öner
  useEffect(() => {
    if (editing || !form.also_create_meta_template || metaNameTouched) return;
    const suggested = suggestMetaTemplateName(form.name);
    if (suggested !== (form.meta_template_name || "")) {
      onChange({ ...form, meta_template_name: suggested });
    }
    // form/onChange bilinçli dışarıda — yalnızca name / checkbox
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.name, form.also_create_meta_template, metaNameTouched, editing]);

  const filteredMetaTemplates = useMemo(() => {
    const q = form.name.trim();
    if (!q) return metaTemplates;
    const slug = suggestMetaTemplateName(form.name);
    return metaTemplates.filter((t) => {
      const n = t.name || "";
      const body = t.body_named || "";
      return (
        trIncludes(n, q)
        || trIncludes(n, slug)
        || trFold(slug).includes(trFold(n))
        || trIncludes(body, q)
      );
    });
  }, [metaTemplates, form.name]);

  const { setNode, insert } = useTextareaInsert();
  const livePreviewContext = useLivePreviewContext();
  const rawText = plainTextFromComposer(composerState) || form.body;
  const previewText = resolvePreviewVariables(rawText, livePreviewContext);
  const previewSegments = useMemo(() => parseWhatsAppText(previewText), [previewText]);
  const headerPreview = form.header_type === "TEXT"
    ? resolvePreviewVariables((form.header_text || "").trim(), livePreviewContext)
    : "";
  const footerPreview = (form.footer_text || "").trim();
  const usedVariables = useMemo(() => {
    const blob = `${rawText} ${form.header_text || ""}`;
    const found = blob.match(/\{\{(\w+)\}\}/g) || [];
    return Array.from(new Set(found));
  }, [rawText, form.header_text]);

  const insertVariable = (token: string) => {
    const current = plainTextFromComposer(composerState);
    onComposerChange({ ...composerState, text: insert(current, token) });
  };

  const currentMetaId = form.meta_template_id ?? editing?.meta_template ?? "";
  // Bağlı Meta şablonu ada göre aramada dönmezse seçim boş görünmesin
  const showBoundMetaOption = !!currentMetaId
    && !filteredMetaTemplates.some((t) => t.id === currentMetaId);

  const showOdevRole = form.category === "haftalik_odev";
  const templateGroups = useMemo(() => catalogTemplateGroups(eventCatalog), [eventCatalog]);
  const selectedEvent = eventCatalog?.events.find((e) => e.key === form.bind_event_key) || null;

  const applyEvent = (selection: EventSlotSelection | null) => {
    if (!selection) {
      onChange({
        ...form,
        bind_event_key: "",
        bind_recipient: "",
        bind_on_save: false,
        template_group: "",
      });
      return;
    }
    const role = RECIPIENT_LABELS[selection.slot.recipient_type] || selection.slot.recipient_type;
    const nextBody = form.body || selection.slot.default_body || selection.slot.meta_example_body || "";
    onChange({
      ...form,
      bind_event_key: selection.event.key,
      bind_recipient: selection.slot.recipient_type,
      bind_on_save: true,
      template_group: selection.groupKey,
      name: form.name || `${selection.event.label} — ${role}`,
      body: nextBody,
      meta_template_name: selection.slot.suggested_meta_name || form.meta_template_name,
    });
    if (!form.body && nextBody) {
      onComposerChange(createComposerState(nextBody));
    }
  };
  const now = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

  const groupOptions = useMemo(
    () => [
      { value: "", label: "Genel" },
      ...templateGroups.map((g) => ({ value: g.key, label: g.label })),
    ],
    [templateGroups],
  );
  const audienceSelectOptions = useMemo(
    () => audienceChoices.map(([k, v]) => ({ value: k, label: v })),
    [audienceChoices],
  );
  const categoryOptions = useMemo(
    () => activeCategories.map((c) => ({ value: c.slug, label: c.label })),
    [activeCategories],
  );
  const metaOptions = useMemo(() => {
    const out = [{ value: "", label: "— Yok —" }];
    if (showBoundMetaOption) {
      out.push({
        value: currentMetaId,
        label: `${editing?.meta_template_name || "Bağlı Meta şablonu"} (bağlı)`,
      });
    }
    filteredMetaTemplates.forEach((t) => {
      out.push({ value: t.id, label: `${t.name} (${t.language})` });
    });
    return out;
  }, [showBoundMetaOption, currentMetaId, editing?.meta_template_name, filteredMetaTemplates]);

  const accountOptions = useMemo(
    () => [
      { value: "", label: "Seçin…" },
      ...accounts.map((a) => ({ value: a.id, label: accountLabel(a) })),
    ],
    [accounts],
  );

  return (
    <form onSubmit={onSubmit} className="ts-studio-form">
      <header className="ts-studio-head">
        <div className="ts-studio-head-left">
          <button type="button" className="ts-studio-back" onClick={onCancel}>
            <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
            <span>Listeye dön</span>
          </button>
          <div className="ts-studio-title-wrap">
            <div className="ts-studio-title-row">
              <h2 id="sablon-drawer-title" className="ts-studio-title">
                {editing ? editing.name : "Yeni Mesaj Şablonu"}
              </h2>
              {editing?.is_system_active && (
                <span className="ts-badge is-approved">
                  <span className="ts-badge-dot" aria-hidden="true" />
                  Aktif
                </span>
              )}
            </div>
            <span className="ts-studio-sub">
              {editing ? "Mesaj şablonu · kaydedince tüm gönderimlerde geçerli olur" : "Değişkenli hazır mesaj şablonu"}
            </span>
          </div>
        </div>
        <div className="ts-studio-head-actions">
          <button type="button" className="ts-btn" onClick={onCancel}>
            İptal
          </button>
          <button type="submit" className="ts-btn is-primary" disabled={saving}>
            {saving ? "Kaydediliyor…" : editing ? "Değişiklikleri kaydet" : "Şablonu oluştur"}
          </button>
        </div>
      </header>

      <div className="ts-studio-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={pane === "edit"}
          className={pane === "edit" ? "is-active" : ""}
          onClick={() => onPaneChange?.("edit")}
        >
          Düzenle
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pane === "preview"}
          className={pane === "preview" ? "is-active" : ""}
          onClick={() => onPaneChange?.("preview")}
        >
          Önizleme
        </button>
      </div>

      <div className="ts-studio-scroll">
        <div className="ts-studio-grid">
          <div className="ts-studio-main">
            {editing?.is_system_active && editing.system_usages?.length ? (
              <div className="ts-note is-ok">
                <Zap size={15} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>Aktif sistem şablonu</strong>
                  <ul>
                    {dedupeUsageLabels(editing.system_usages).map((label) => (
                      <li key={label}>{label}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            <section className="ts-card">
              <div className="ts-card-head">
                <span className="ts-card-head-left">
                  <Tag size={14} strokeWidth={2} aria-hidden="true" />
                  1. Tanım ve Kategori
                </span>
              </div>
              <div className="ts-card-body">
                <div className="ts-field">
                  <label className="ts-label" htmlFor="tpl-name">Şablon adı</label>
                  <input
                    id="tpl-name"
                    className="ts-input"
                    required
                    maxLength={200}
                    placeholder="Örn. Taksit hatırlatma"
                    value={form.name}
                    onChange={(e) => onChange({ ...form, name: e.target.value })}
                  />
                </div>

                {!editing && (
                  <>
                    <NotificationEventPicker
                      catalog={eventCatalog}
                      eventKey={form.bind_event_key}
                      recipient={form.bind_recipient}
                      onSelect={applyEvent}
                    />
                    {form.bind_event_key && (
                      <label className="ts-check">
                        <input
                          type="checkbox"
                          checked={!!form.bind_on_save}
                          onChange={(e) => onChange({ ...form, bind_on_save: e.target.checked })}
                        />
                        <span>
                          Kaydedince bildirim olayına bağla
                          <small>{form.bind_event_key}</small>
                        </span>
                      </label>
                    )}
                  </>
                )}

                <div className="ts-row-2">
                  <div className="ts-field">
                    <span className="ts-label">Kategori</span>
                    <AuraSelect
                      id="tpl-cat"
                      value={form.category}
                      options={categoryOptions}
                      ariaLabel="Kategori"
                      size="sm"
                      onChange={(val) => onChange({ ...form, category: val, odev_pdf_role: "" })}
                    />
                  </div>
                  <div className="ts-field">
                    <span className="ts-label">Hedef kitle</span>
                    <AuraSelect
                      id="tpl-audience"
                      value={form.audience_scope}
                      options={audienceSelectOptions}
                      ariaLabel="Hedef kitle"
                      size="sm"
                      onChange={(val) => onChange({ ...form, audience_scope: val })}
                    />
                  </div>
                </div>

                <div className="ts-field">
                  <span className="ts-label">Şablon grubu</span>
                  <AuraSelect
                    id="tpl-group"
                    value={form.template_group || ""}
                    options={groupOptions}
                    ariaLabel="Şablon grubu"
                    size="sm"
                    onChange={(val) => onChange({ ...form, template_group: val })}
                  />
                </div>

                {showOdevRole && (
                  <div className="ts-field">
                    <span className="ts-label">Ödev WhatsApp gönderim rolü</span>
                    <AuraSelect
                      id="tpl-odev-role"
                      value={form.odev_pdf_role ?? editing?.odev_pdf_role ?? ""}
                      options={ODEV_PDF_ROLE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      ariaLabel="Ödev WhatsApp gönderim rolü"
                      size="sm"
                      onChange={(val) => onChange({ ...form, odev_pdf_role: val })}
                    />
                  </div>
                )}
              </div>
            </section>

            <section className="ts-card">
              <div className="ts-card-head">
                <span className="ts-card-head-left">
                  <MessageSquareText size={14} strokeWidth={2} aria-hidden="true" />
                  2. Mesaj İçeriği
                </span>
                <span className="ts-num">{rawText.length} kr</span>
              </div>
              <div className="ts-card-body">
                <MessageComposer
                  id="tpl-body"
                  value={composerState}
                  onChange={onComposerChange}
                  showPreview={false}
                  placeholder="Merhaba {{veli_ad}}, …"
                  onTextareaMount={setNode}
                />
                <TemplateVariablePanel
                  category={form.category}
                  allowedKeys={selectedEvent?.variables}
                  onInsert={insertVariable}
                />
              </div>
            </section>

            <section className="ts-card">
              <div className="ts-card-head">
                <span className="ts-card-head-left">
                  <LayoutTemplate size={14} strokeWidth={2} aria-hidden="true" />
                  3. Başlık ve Alt Bilgi
                </span>
              </div>
              <div className="ts-card-body">
                <div className="ts-row-2">
                  <div className="ts-field">
                    <span className="ts-label">Başlık türü</span>
                    <AuraSelect
                      id="tpl-header-type"
                      value={form.header_type || "NONE"}
                      options={[
                        { value: "NONE", label: "Yok" },
                        { value: "TEXT", label: "Metin" },
                      ]}
                      ariaLabel="Başlık türü"
                      size="sm"
                      onChange={(val) => onChange({ ...form, header_type: val as "NONE" | "TEXT" })}
                    />
                  </div>
                  {form.header_type === "TEXT" && (
                    <div className="ts-field">
                      <label className="ts-label" htmlFor="tpl-header-text">
                        Başlık metni ({(form.header_text || "").length}/60)
                      </label>
                      <input
                        id="tpl-header-text"
                        className="ts-input"
                        maxLength={60}
                        value={form.header_text || ""}
                        placeholder="Örn. Ödeme hatırlatması"
                        onChange={(e) => onChange({ ...form, header_text: e.target.value })}
                      />
                    </div>
                  )}
                </div>

                <div className="ts-field">
                  <label className="ts-label" htmlFor="tpl-footer">
                    Alt bilgi ({(form.footer_text || "").length}/60)
                  </label>
                  <input
                    id="tpl-footer"
                    className="ts-input"
                    maxLength={60}
                    value={form.footer_text || ""}
                    placeholder="Örn. 3K Kampüs — Bilgilendirme mesajı"
                    onChange={(e) => onChange({ ...form, footer_text: e.target.value })}
                  />
                </div>
              </div>
            </section>

            <section className="ts-card">
              <div className="ts-card-head">
                <span className="ts-card-head-left">
                  <Link2 size={14} strokeWidth={2} aria-hidden="true" />
                  4. Meta Eşleşmesi
                </span>
              </div>
              <div className="ts-card-body">
                <div className="ts-field">
                  <span className="ts-label">Meta karşılığı (24s kapalıyken kullanılır)</span>
                  <AuraSelect
                    id="tpl-meta"
                    value={currentMetaId}
                    options={metaOptions}
                    disabled={!editing && !!form.also_create_meta_template}
                    ariaLabel="Meta karşılığı"
                    size="sm"
                    onChange={(val) => onChange({
                      ...form,
                      meta_template_id: val,
                      also_create_meta_template: val ? false : form.also_create_meta_template,
                    })}
                  />
                </div>

                {!editing && (
                  <>
                    <label className="ts-check">
                      <input
                        type="checkbox"
                        checked={!!form.also_create_meta_template}
                        disabled={!!form.meta_template_id}
                        onChange={(e) => {
                          setMetaNameTouched(false);
                          onChange({
                            ...form,
                            also_create_meta_template: e.target.checked,
                            meta_template_id: e.target.checked ? "" : form.meta_template_id,
                            meta_channel_config_id:
                              form.meta_channel_config_id
                              || accounts.find((a) => a.is_default)?.id
                              || accounts[0]?.id
                              || "",
                            meta_template_name: e.target.checked
                              ? suggestMetaTemplateName(form.name)
                              : form.meta_template_name,
                          });
                        }}
                      />
                      <span>Aynı metinle Meta taslağı da oluştur</span>
                    </label>

                    {form.also_create_meta_template && (
                      <div className="ts-row-2">
                        <div className="ts-field">
                          <span className="ts-label">WhatsApp hesabı</span>
                          <AuraSelect
                            id="tpl-meta-account"
                            value={form.meta_channel_config_id || ""}
                            options={accountOptions}
                            ariaLabel="WhatsApp hesabı"
                            size="sm"
                            onChange={(val) => onChange({ ...form, meta_channel_config_id: val })}
                          />
                        </div>
                        <div className="ts-field">
                          <label className="ts-label" htmlFor="tpl-meta-name">Meta şablon adı</label>
                          <input
                            id="tpl-meta-name"
                            className="ts-input is-mono"
                            placeholder="otomatik (küçük_harf)"
                            value={form.meta_template_name || ""}
                            onChange={(e) => {
                              setMetaNameTouched(true);
                              onChange({ ...form, meta_template_name: e.target.value });
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>

            {editing && onDelete && (
              <section className="ts-card">
                <div className="ts-card-head">
                  <span className="ts-card-head-left">
                    <Wrench size={14} strokeWidth={2} aria-hidden="true" />
                    İşlemler
                  </span>
                </div>
                <div className="ts-card-body">
                  <div className="ts-btnbar">
                    <button type="button" className="ts-btn is-sm is-danger" onClick={onDelete}>
                      <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                      <span>Şablonu sil</span>
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>

          <aside className="ts-studio-side">
            <div className="ts-card">
              <div className="ts-card-head">
                <span>Canlı WhatsApp Önizleme</span>
                <span className="ts-num">{rawText.length} kr</span>
              </div>
              <div className="ts-preview-canvas">
                <div className="ts-preview-bubble">
                  {headerPreview ? <p className="ts-b-head">{headerPreview}</p> : null}
                  <p>
                    {hasVisibleWhatsAppText(previewText)
                      ? previewSegments.map((seg, i) =>
                          seg.type === "bold" ? (
                            <strong key={i}>{seg.content}</strong>
                          ) : seg.type === "italic" ? (
                            <em key={i}>{seg.content}</em>
                          ) : seg.type === "strike" ? (
                            <s key={i}>{seg.content}</s>
                          ) : seg.type === "mono" || seg.type === "code" ? (
                            <code key={i}>{seg.content}</code>
                          ) : seg.type === "variable" ? (
                            <span key={i} className="wa-var">{seg.content}</span>
                          ) : (
                            <span key={i}>{seg.content}</span>
                          ),
                        )
                      : "Mesajınız burada görünecek…"}
                  </p>
                  {footerPreview ? <p className="ts-b-foot">{footerPreview}</p> : null}
                  <div style={{ display: "flex", justifyContent: "flex-end", fontSize: 11, opacity: 0.7 }}>
                    {now} ✓✓
                  </div>
                </div>
              </div>
            </div>

            {usedVariables.length > 0 && (
              <div className="ts-card">
                <div className="ts-card-head">
                  <span>Kullanılan Değişkenler</span>
                  <span className="ts-num">{usedVariables.length}</span>
                </div>
                <div className="ts-varlist">
                  {usedVariables.map((v) => (
                    <span key={v} className="ts-varpill">{v}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="ts-note is-info">
              <Info size={14} strokeWidth={2} aria-hidden="true" />
              <span>*kalın* · _italik_ · ~üstü çizili~ biçimlendirmeleri desteklenir.</span>
            </div>
          </aside>
        </div>
      </div>

      <footer className="ts-studio-mfoot">
        <button type="button" className="ts-btn" onClick={onCancel}>İptal</button>
        <button type="submit" className="ts-btn is-primary" disabled={saving}>
          {saving ? "Kaydediliyor…" : editing ? "Kaydet" : "Oluştur"}
        </button>
      </footer>
    </form>
  );
}

export function templateFormToComposer(body: string): ComposerState {
  return createComposerState(body);
}

export function composerToTemplateForm(
  form: TemplateEditorForm,
  composerState: ComposerState,
): TemplateEditorForm {
  return { ...form, body: plainTextFromComposer(composerState) };
}
