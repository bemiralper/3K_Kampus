"use client";

import { createPortal } from "react-dom";
import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  ArrowLeft,
  MoreVertical,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Copy,
  CornerUpLeft,
  FilePenLine,
  LayoutTemplate,
  Link2,
  Lock,
  MessageSquareText,
  MousePointerClick,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import {
  CommConfirmDialog,
  CommDialog,
  NotificationEventPicker,
  type CommConfirmState,
} from "@/components/communication";
import { suggestMetaTemplateName } from "@/components/communication/TemplateEditorPanel";
import UnsavedChangesModal from "@/components/UnsavedChangesModal";
import { useUnsavedChangesGuard } from "@/lib/hooks/useUnsavedChangesGuard";
import {
  dedupeUsageLabels,
  formatTemplatePlainPreview,
  humanizeTemplateTitle,
  WrappableSlug,
} from "@/components/communication/TemplatePreviewText";
import TemplateInspectorPanel, {
  extractTemplateVariables,
} from "@/components/communication/TemplateInspectorPanel";
import MessageComposer from "@/components/communication/MessageComposer";
import TemplateVariablePanel from "@/components/communication/TemplateVariablePanel";
import type { EventSlotSelection } from "@/components/communication/notification-event-utils";
import { catalogTemplateGroups } from "@/components/communication/notification-event-utils";
import { useTextareaInsert } from "@/components/communication/useTextareaInsert";
import { useSheetChrome } from "@/components/communication/useSheetChrome";
import {
  createComposerState,
  hasVisibleWhatsAppText,
  insertAtCursor,
  parseWhatsAppText,
  resolvePreviewVariables,
  TEMPLATE_VARIABLES,
  type ComposerState,
} from "@/components/communication/composer-utils";
import { useLivePreviewContext } from "@/components/communication/useLivePreviewContext";
import "@/components/communication/communication.css";
import { useHubActionsSlot } from "@/components/communication/useHubActionsSlot";
import "@/components/communication/templates-studio.css";
import {
  WhatsAppAccount,
  WhatsAppMetaTemplateItem,
  META_TEMPLATE_USAGE_LABELS,
  MetaTemplateButton,
  MetaTemplateHeader,
  MetaTemplateUsage,
  NotificationEventCatalog,
  cloneLocalMetaTemplate,
  createAppTemplateFromMeta,
  createLocalMetaTemplate,
  bulkDeleteLocalMetaTemplates,
  deleteLocalMetaTemplate,
  fetchLocalMetaTemplates,
  fetchNotificationEvents,
  fetchWhatsAppAccounts,
  importAppTemplatesFromMeta,
  refreshLocalMetaTemplateStatus,
  resubmitLocalMetaTemplate,
  saveNotificationBinding,
  seedAcademicScheduleTemplates,
  seedDuyuruMetaTemplates,
  seedKayitSozlesmeTemplates,
  seedOzelDersTemplates,
  seedPersonalChatTemplates,
  submitLocalMetaTemplate,
  syncWhatsAppAccountTemplates,
  updateLocalMetaTemplate,
  uploadMetaTemplateExampleMedia,
} from "@/lib/communication-api";
import {
  notifyCommunicationTemplateUsageChanged,
  useRefreshOnCommunicationTemplateUsageChange,
} from "@/lib/communication-template-usage-sync";

const STATUS_TONE: Record<string, string> = {
  DRAFT: "is-draft",
  SUBMITTED: "is-pending",
  PENDING: "is-pending",
  APPROVED: "is-approved",
  REJECTED: "is-rejected",
  PAUSED: "is-disabled",
  DISABLED: "is-disabled",
};

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Taslak",
  SUBMITTED: "Meta'ya Gönderildi",
  PENDING: "İncelemede",
  APPROVED: "Onaylandı",
  REJECTED: "Reddedildi",
  PAUSED: "Duraklatıldı",
  DISABLED: "Devre Dışı",
};

const CATEGORY_LABELS: Record<string, string> = {
  UTILITY: "Bilgilendirme",
  MARKETING: "Pazarlama",
  AUTHENTICATION: "Doğrulama",
};

const LANGUAGE_LABELS: Record<string, string> = {
  tr: "Türkçe",
  en: "English",
  en_US: "English (US)",
};

/** Metrik kutularının filtre değerleri; İncelemede = PENDING + SUBMITTED. */
const PENDING_ANY = "PENDING_ANY";

const STATUS_SELECT_OPTIONS: [string, string][] = [
  ["", "Tüm durumlar"],
  ["APPROVED", "Onaylandı"],
  [PENDING_ANY, "İncelemede"],
  ["DRAFT", "Taslak"],
  ["REJECTED", "Reddedildi"],
  ["PAUSED", "Duraklatıldı"],
  ["DISABLED", "Devre dışı"],
];

const HEADER_MEDIA_LABEL: Record<string, string> = {
  IMAGE: "Görsel başlık",
  VIDEO: "Video başlık",
  DOCUMENT: "Belge başlık",
};

const VAR_TOKEN = /\{\{\s*\w+\s*\}\}/;
const HEADER_FORMAT_CHARS = /[*_~`]/;
/** Meta başlık: emoji / ifade simgesi (BMP dışı + yaygın semboller). */
const HEADER_EMOJI =
  /[\u{1F300}-\u{1FAFF}\u{2700}-\u{27BF}\u{2600}-\u{26FF}\u{1F1E0}-\u{1F1FF}\u{FE00}-\u{FE0F}\u{200D}]/u;

/** Değişkenler çıkınca geriye okunur sabit metin kalıyor mu? */
const hasStaticText = (text: string): boolean =>
  !!(text || "").replace(new RegExp(VAR_TOKEN, "g"), "").trim();

const templateContentIssues = (
  body: string,
  header: MetaTemplateHeader,
  footer: string,
): string[] => {
  const issues: string[] = [];
  const text = (body || "").trim();
  // Meta "değişkenle başlama/bitme" kuralını şablonun bütününe uygular:
  // başlıkta sabit metin/medya varsa gövde değişkenle başlayabilir, alt bilgi
  // varsa değişkenle bitebilir.
  const headerType = (header?.type || "").toUpperCase();
  const hasLeadingText = headerType === "TEXT"
    ? hasStaticText(header?.text || "")
    : ["IMAGE", "VIDEO", "DOCUMENT"].includes(headerType);
  const hasTrailingText = !!(footer || "").trim();
  if (text) {
    const tokens = Array.from(text.matchAll(new RegExp(VAR_TOKEN, "g")));
    const last = tokens[tokens.length - 1];
    if (text.search(VAR_TOKEN) === 0 && !hasLeadingText) {
      issues.push(
        'Mesaj bir değişkenle başlayamaz. Başına sabit metin ekleyin veya "Metin" türünde bir başlık girin.',
      );
    }
    if (
      last
      && (last.index ?? 0) + last[0].length === text.length
      && !hasTrailingText
    ) {
      issues.push(
        "Mesaj bir değişkenle bitemez. Sonuna sabit metin ekleyin veya alt bilgi girin.",
      );
    }
    if (/\}\}\s*\{\{/.test(text)) {
      issues.push("İki değişken yan yana olamaz; aralarına açıklayıcı metin ekleyin.");
    }
    if (text.length > 1024) {
      issues.push(`Mesaj gövdesi en fazla 1024 karakter olabilir (şu an ${text.length}).`);
    }
  }

  const headerRaw = (header?.type || "").toUpperCase() === "TEXT" ? header?.text || "" : "";
  const headerText = headerRaw.trim();
  if ((header?.type || "").toUpperCase() === "TEXT" && !headerText) {
    issues.push('Başlık türü "Metin" seçildi ancak başlık metni boş.');
  }
  if (headerText) {
    if (/\r|\n/.test(headerRaw)) {
      issues.push("Başlık metninde yeni satır kullanılamaz. Tek satır yazın.");
    }
    if (HEADER_FORMAT_CHARS.test(headerText)) {
      issues.push(
        "Başlık metninde yıldız (*) veya biçimlendirme (*kalın*, _italik_, ~üstü çizili~, `kod`) kullanılamaz.",
      );
    }
    if (HEADER_EMOJI.test(headerText)) {
      issues.push("Başlık metninde emoji / ifade simgesi kullanılamaz.");
    }
    const headerTokens = Array.from(headerText.matchAll(new RegExp(VAR_TOKEN, "g")));
    if (headerTokens.length > 1) {
      issues.push("Başlık metninde en fazla bir değişken kullanılabilir.");
    }
    if (headerText.length > 60) {
      issues.push("Başlık metni en fazla 60 karakter olabilir.");
    }
    const headerLast = headerTokens[headerTokens.length - 1];
    const headerStartsVar = headerText.search(VAR_TOKEN) === 0;
    const headerEndsVar = !!(
      headerLast
      && (headerLast.index ?? 0) + headerLast[0].length === headerText.length
    );
    if (headerStartsVar || headerEndsVar) {
      issues.push("Başlık metni değişkenle başlayamaz veya bitemez; sabit metinle çevreleyin.");
    }
  }
  // Meta FOOTER parametre kabul etmez; değişkenler gönderim öncesi sabitlenir.
  if (footer && VAR_TOKEN.test(footer) && !hasStaticText(footer)) {
    issues.push("Alt bilgi yalnızca değişkenden oluşamaz; yanına sabit metin ekleyin.");
  }
  return issues;
};

const emptyForm = () => ({
  name: "",
  language: "tr",
  meta_category: "UTILITY",
  usage_scope: "ALL" as MetaTemplateUsage,
  body_named: "",
  footer_text: "",
  header: { type: "NONE" } as MetaTemplateHeader,
  buttons: [] as MetaTemplateButton[],
  also_create_app_template: true,
  app_template_name: "",
  template_group: "",
  campaign_audience: "",
  example_values: {} as Record<string, string>,
});

const PAGE_SIZE = 12;

const CATEGORY_CARDS: { value: string; title: string; shortTitle: string; desc: string }[] = [
  { value: "UTILITY", title: "Bilgilendirme (Utility)", shortTitle: "Bilgilendirme", desc: "Ders, yoklama, ödeme ve işlem bildirimleri" },
  { value: "MARKETING", title: "Pazarlama", shortTitle: "Pazarlama", desc: "Duyuru, kampanya ve bilgilendirme mesajları" },
  { value: "AUTHENTICATION", title: "Doğrulama (OTP)", shortTitle: "Doğrulama", desc: "Tek kullanımlık giriş ve onay kodları" },
];

const FOOTER_MAX = 60;
/** Alt bilgi sabitlendiği için yalnızca kurum/şube gibi değişmeyen alanlar anlamlı. */
const FOOTER_VARIABLE_KEYS = ["kurum_ad", "sube"];

export default function MetaSablonlarClient() {
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [templates, setTemplates] = useState<WhatsAppMetaTemplateItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sharedWabaCount, setSharedWabaCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [inspectedId, setInspectedId] = useState<string>("");
  const [page, setPage] = useState(1);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [eventCatalog, setEventCatalog] = useState<NotificationEventCatalog | null>(null);
  const [editing, setEditing] = useState<WhatsAppMetaTemplateItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const [form, setForm] = useState(emptyForm());
  const [bindContext, setBindContext] = useState<{
    eventKey: string;
    recipient: string;
    bind: boolean;
  } | null>(null);
  const { setNode: setBodyNode, insert: insertIntoBody } = useTextareaInsert();
  const footerRef = useRef<HTMLInputElement | null>(null);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const [confirmState, setConfirmState] = useState<CommConfirmState | null>(null);
  const [cloneTarget, setCloneTarget] = useState<WhatsAppMetaTemplateItem | null>(null);
  const [cloneName, setCloneName] = useState("");
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [initialSnap, setInitialSnap] = useState<string>("");
  const loadSeqRef = useRef(0);
  const hubActionsSlot = useHubActionsSlot();

  const currentSnap = useMemo(() => JSON.stringify(form), [form]);
  const isStudioDirty = sheetOpen && Boolean(initialSnap) && currentSnap !== initialSnap;

  const unsavedGuard = useUnsavedChangesGuard({
    isDirty: isStudioDirty,
    enabled: sheetOpen && !saving,
    title: "Kaydedilmemiş değişiklikler",
    message: "Bu şablonda kaydedilmemiş değişiklikler var. Çıkarsanız değişiklikler kaybolacak.",
  });

  const forceCloseSheet = useCallback(() => {
    setSheetOpen(false);
    setBindContext(null);
    setInitialSnap("");
    unsavedGuard.markClean();
  }, [unsavedGuard]);

  const closeSheet = useCallback(() => {
    if (saving) return;
    if (isStudioDirty) {
      unsavedGuard.requestNavigation(forceCloseSheet);
      return;
    }
    forceCloseSheet();
  }, [saving, isStudioDirty, unsavedGuard, forceCloseSheet]);

  useSheetChrome(sheetOpen, closeSheet);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 280);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!toolsRef.current?.contains(e.target as Node)) setToolsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setToolsOpen(false);
        toolsRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  const loadAccounts = useCallback(async () => {
    const res = await fetchWhatsAppAccounts({ activeOnly: true });
    const list = res.accounts || [];
    setAccounts(list);
    setAccountId((prev) => {
      if (prev && list.some((a) => a.id === prev)) return prev;
      const params = typeof window !== "undefined"
        ? new URLSearchParams(window.location.search)
        : null;
      const fromUrl = params?.get("account") || "";
      if (fromUrl && list.some((a) => a.id === fromUrl)) return fromUrl;
      return list.find((a) => a.is_default)?.id || list[0]?.id || "";
    });
  }, []);

  // Durum filtresi istemcide uygulanır; metrik kutuları gerçek sayıları göstersin.
  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchLocalMetaTemplates({
        account_id: accountId || undefined,
        meta_category: categoryFilter || undefined,
        language: languageFilter || undefined,
        search: debouncedSearch || undefined,
        template_group: groupFilter || undefined,
      });
      if (seq !== loadSeqRef.current) return;
      const next = res.templates || [];
      setTemplates(next);
      setSelectedIds((prev) => prev.filter((id) => next.some((t) => t.id === id)));
      setSharedWabaCount(res.shared_waba_account_count || 0);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Şablonlar yüklenemedi");
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [accountId, categoryFilter, groupFilter, languageFilter, debouncedSearch]);

  useEffect(() => {
    loadAccounts().catch(() => setError("WhatsApp hesapları yüklenemedi"));
  }, [loadAccounts]);

  useEffect(() => {
    fetchNotificationEvents()
      .then(setEventCatalog)
      .catch(() => setEventCatalog(null));
  }, []);

  const templateGroups = useMemo(() => catalogTemplateGroups(eventCatalog), [eventCatalog]);

  const applyEventSelection = useCallback((selection: EventSlotSelection | null, bind = true) => {
    if (!selection) {
      setBindContext(null);
      setForm((f) => ({ ...f, template_group: "" }));
      return;
    }
    const { event, slot, groupKey } = selection;
    setBindContext({ eventKey: event.key, recipient: slot.recipient_type, bind });
    setForm((f) => ({
      ...f,
      name: slot.suggested_meta_name || f.name,
      body_named: slot.meta_example_body || f.body_named,
      usage_scope: "SYSTEM",
      template_group: groupKey,
      header: event.has_document
        ? ({ type: "DOCUMENT" } as MetaTemplateHeader)
        : event.has_image
          ? ({ type: "IMAGE" } as MetaTemplateHeader)
          : f.header?.type && f.header.type !== "NONE"
            ? f.header
            : ({ type: "NONE" } as MetaTemplateHeader),
      also_create_app_template: true,
      app_template_name: `${event.label} — ${
        slot.recipient_type === "VELI"
          ? "Veli"
          : slot.recipient_type === "OGRENCI"
            ? "Öğrenci"
            : "Personel"
      }`,
    }));
  }, []);

  useEffect(() => {
    if (accountId) load();
  }, [accountId, load]);

  useRefreshOnCommunicationTemplateUsageChange(() => {
    if (accountId) return load();
  });

  // Bildirim Şablonları ekranından "bu olay için şablon oluştur" kısayolu
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const eventKey = params.get("event");
    const recipient = (params.get("recipient") || "").toUpperCase();
    const shouldBind = params.get("bind") === "1";
    if (!eventKey || !recipient) return;

    let cancelled = false;
    (async () => {
      try {
        const catalog = await fetchNotificationEvents();
        if (cancelled) return;
        setEventCatalog(catalog);
        const event = catalog.events.find((e) => e.key === eventKey);
        const slot = event?.slots.find((s) => s.recipient_type === recipient);
        if (!event || !slot) return;
        const groupKey = event.template_group
          || (event.group ? `${event.module}:${event.group}` : event.module);
        setEditing(null);
        setForm({
          ...emptyForm(),
          name: slot.suggested_meta_name,
          body_named: slot.meta_example_body,
          usage_scope: "SYSTEM",
          template_group: groupKey,
          header: event.has_document
            ? ({ type: "DOCUMENT" } as MetaTemplateHeader)
            : event.has_image
              ? ({ type: "IMAGE" } as MetaTemplateHeader)
              : ({ type: "NONE" } as MetaTemplateHeader),
          also_create_app_template: true,
          app_template_name: `${event.label} — ${recipient === "VELI" ? "Veli" : recipient === "OGRENCI" ? "Öğrenci" : "Personel"}`,
        });
        setBindContext({ eventKey, recipient, bind: shouldBind });
        setPane("edit");
        setSheetOpen(true);
        const cleanParams = new URLSearchParams(window.location.search);
        cleanParams.delete("event");
        cleanParams.delete("recipient");
        cleanParams.delete("bind");
        const cleanQs = cleanParams.toString();
        window.history.replaceState({}, "", cleanQs ? `${window.location.pathname}?${cleanQs}` : window.location.pathname);
        setMessage(
          shouldBind
            ? `${event.label} olayı için şablon taslağı hazır. Kaydedince bu olaya otomatik bağlanır.`
            : `${event.label} olayı için şablon taslağı hazırlandı.`,
        );
      } catch {
        // kısayol ön dolgusu başarısızsa normal oluşturma akışı çalışır
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const livePreviewContext = useLivePreviewContext();
  const previewText = useMemo(
    () => resolvePreviewVariables(form.body_named || "", livePreviewContext, { normalizeParamValues: true }),
    [form.body_named, livePreviewContext],
  );

  const openCreate = () => {
    const next = emptyForm();
    setEditing(null);
    setBindContext(null);
    setForm(next);
    setInitialSnap(JSON.stringify(next));
    unsavedGuard.resetBypass();
    setPane("edit");
    setSheetOpen(true);
    setMessage(null);
    setError(null);
  };

  const openEdit = (t: WhatsAppMetaTemplateItem) => {
    const next = {
      name: t.name,
      language: t.language || "tr",
      meta_category: t.meta_category || "UTILITY",
      usage_scope: (t.usage_scope as MetaTemplateUsage) || "ALL",
      body_named: t.body_named || "",
      footer_text: t.footer_text || "",
      header: (t.header_json as MetaTemplateHeader) || { type: "NONE" },
      buttons: (t.buttons_json as MetaTemplateButton[]) || [],
      also_create_app_template: false,
      app_template_name: "",
      template_group: t.template_group || "",
      campaign_audience: t.campaign_audience || "",
      example_values: { ...(t.example_values_json || {}) },
    };
    setEditing(t);
    setBindContext(null);
    setForm(next);
    setInitialSnap(JSON.stringify(next));
    unsavedGuard.resetBypass();
    setPane("edit");
    setSheetOpen(true);
    setMessage(null);
    setError(null);
  };

  const payload = () => ({
    channel_config_id: accountId,
    name: form.name,
    language: form.language,
    meta_category: form.meta_category,
    usage_scope: form.usage_scope,
    body_named: form.body_named,
    footer_text: form.footer_text,
    header_json: form.header?.type && form.header.type !== "NONE" ? form.header : {},
    buttons_json: form.buttons,
    template_group: form.template_group || "",
    campaign_audience: form.usage_scope === "CAMPAIGN"
      ? (form.campaign_audience || "genel")
      : (form.campaign_audience || ""),
    example_values_json: form.example_values,
    also_create_app_template: !editing && !!form.also_create_app_template,
    app_template_name:
      !editing && form.also_create_app_template
        ? (form.app_template_name || undefined)
        : undefined,
  });

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      if (editing) {
        // Meta'ya gitmiş şablonun içeriği değişemez; yalnızca yerel kullanım alanı güncellenir.
        const isLocked = editing.status === "APPROVED"
          || editing.status === "PENDING"
          || editing.status === "SUBMITTED";
        const updated = await updateLocalMetaTemplate(
          editing.id,
          isLocked
            ? {
                usage_scope: form.usage_scope,
                template_group: form.template_group || "",
                campaign_audience: form.usage_scope === "CAMPAIGN"
                  ? (form.campaign_audience || "genel")
                  : (form.campaign_audience || ""),
              }
            : payload(),
        );
        setMessage(
          isLocked
            ? `Kullanım alanı güncellendi: ${
              META_TEMPLATE_USAGE_LABELS[(updated.usage_scope as MetaTemplateUsage)]
              || updated.usage_scope
              || form.usage_scope
            }.`
            : "Şablon kaydedildi.",
        );
        const nextForm = {
          ...form,
          usage_scope: (updated.usage_scope as MetaTemplateUsage) || form.usage_scope,
        };
        setEditing(updated);
        setForm(nextForm);
        setInitialSnap(JSON.stringify(nextForm));
      } else {
        const created = await createLocalMetaTemplate(payload());
        const appName = created.pairing?.app_template?.name;
        let bindNote = "";
        if (bindContext?.bind && bindContext.eventKey && bindContext.recipient) {
          try {
            await saveNotificationBinding({
              event_key: bindContext.eventKey,
              recipient_type: bindContext.recipient as "VELI" | "OGRENCI" | "PERSONEL",
              channel_config_id: accountId || null,
              meta_template_id: created.id,
              message_template_id: created.pairing?.app_template?.id || null,
              send_mode: "AUTO",
              is_active: true,
            });
            notifyCommunicationTemplateUsageChanged();
            bindNote = ` Bildirim olayı (${bindContext.eventKey}) bağlandı.`;
          } catch (bindErr) {
            bindNote = ` Şablon oluştu ancak olaya bağlanamadı: ${
              bindErr instanceof Error ? bindErr.message : "hata"
            }`;
          }
        }
        setMessage(
          (created.info
            || (
              appName
                ? `Meta taslağı oluşturuldu ve uygulama şablonu eklendi (“${appName}”).`
                : "Meta taslağı oluşturuldu."
            )) + bindNote,
        );
        setEditing(created);
        setInitialSnap(JSON.stringify(form));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kayıt başarısız");
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (
    label: string,
    fn: () => Promise<WhatsAppMetaTemplateItem>,
  ) => {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await fn();
      const nextForm = {
        ...form,
        body_named: updated.body_named || form.body_named,
        footer_text: updated.footer_text || "",
        header: (updated.header_json as MetaTemplateHeader) || form.header,
        buttons: (updated.buttons_json as MetaTemplateButton[]) || [],
      };
      setEditing(updated);
      setForm(nextForm);
      setInitialSnap(JSON.stringify(nextForm));
      setMessage(label);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "İşlem başarısız");
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    if (!accountId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await syncWhatsAppAccountTemplates(accountId);
      const n = res.upserted ?? res.templates?.length ?? 0;
      const reverted = res.reverted ?? 0;
      const accounts = res.accounts_synced || 1;
      const base =
        accounts > 1
          ? `${n} şablon senkronize edildi (${accounts} hesap, aynı WABA).`
          : `${n} şablon senkronize edildi.`;
      setMessage(
        reverted
          ? `${base} Meta’da olmayan ${reverted} şablon taslağa alındı.`
          : base,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Senkron başarısız");
    } finally {
      setSaving(false);
    }
  };

  const handleImportAppTemplates = () => {
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setConfirmState({
      title: "Mesaj şablonlarına aktar",
      description:
        "Bu hesaptaki henüz mesaj karşılığı olmayan Meta şablonları mesaj şablonlarına aktarılsın mı? "
        + "24s pencere açıkken mesaj, kapalıyken Meta şablonu kullanılır.",
      confirmLabel: "Aktar",
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await importAppTemplatesFromMeta({ channel_config_id: accountId });
          setMessage(
            `${res.created_count} şablon mesaj şablonlarına aktarıldı`
            + (res.skipped_count ? `, ${res.skipped_count} atlandı.` : ".")
            + (res.info ? ` ${res.info}` : ""),
          );
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Aktarım başarısız");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleSeedDuyuruTemplates = () => {
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setConfirmState({
      title: "Toplu mesaj taslakları oluştur (27 şablon)",
      description:
        "Duyuru, hatırlatma ve bilgilendirme aileleri (metin/görsel/PDF × veli/öğrenci/personel) oluşturulacak. "
        + "Mevcut aynı adlı şablonlar atlanır. Görsel/PDF için örnek medya yükleyip Meta onayına gönderin.",
      confirmLabel: "Taslakları oluştur",
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await seedDuyuruMetaTemplates({ channel_config_id: accountId });
          const errText = (res.errors || []).length ? ` Hatalar: ${res.errors.join("; ")}` : "";
          setMessage(
            (res.info
              || `${res.created_count} taslak, ${res.updated_count || 0} güncellendi, ${res.skipped_count} atlandı.`)
            + (res.next_steps?.length ? ` → ${res.next_steps[0]}` : "")
            + errText,
          );
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Toplu mesaj taslakları oluşturulamadı");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleSeedAcademicSchedule = () => {
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setConfirmState({
      title: "Ders programı taslakları oluştur",
      description:
        "Sınıf Programı (veli/öğrenci) ve Öğretmen Programı (DOCUMENT) taslakları ile mesaj şablonları "
        + "oluşturulup Otomatik Bildirimler’e bağlanacak.",
      confirmLabel: "Taslakları oluştur",
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await seedAcademicScheduleTemplates({
            channel_config_id: accountId,
            bind: true,
          });
          const errText = (res.errors || []).length ? ` Hatalar: ${res.errors.join("; ")}` : "";
          setMessage(
            (res.info || "Ders programı taslakları hazır.")
            + (res.next_steps?.length ? ` → ${res.next_steps[0]}` : "")
            + errText,
          );
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Ders programı taslakları oluşturulamadı");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleSeedKayitSozlesme = () => {
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setConfirmState({
      title: "Kayıt sözleşmesi taslağı oluştur",
      description:
        "ogrenci_kayit_sozlesme_personel Meta taslağı ve mesaj şablonu oluşturulup "
        + "ogrenci.kayit_sozlesme olayına bağlanacak.",
      confirmLabel: "Taslağı oluştur",
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await seedKayitSozlesmeTemplates({
            channel_config_id: accountId,
            bind: true,
          });
          const errText = (res.errors || []).length ? ` Hatalar: ${res.errors.join("; ")}` : "";
          setMessage(
            (res.info || "Kayıt sözleşmesi taslağı hazır.")
            + (res.next_steps?.length ? ` → ${res.next_steps[0]}` : "")
            + errText,
          );
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Kayıt sözleşmesi taslağı oluşturulamadı");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleSeedOzelDers = () => {
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setConfirmState({
      title: "Özel ders taslakları oluştur",
      description:
        "6 özel ders Meta taslağı ve mesaj şablonları oluşturulup Otomatik Bildirimler’deki "
        + "Özel Ders olaylarına bağlanacak.",
      confirmLabel: "Taslakları oluştur",
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await seedOzelDersTemplates({
            channel_config_id: accountId,
            bind: true,
          });
          const errText = (res.errors || []).length ? ` Hatalar: ${res.errors.join("; ")}` : "";
          setMessage(
            (res.info || "Özel ders taslakları hazır.")
            + (res.next_steps?.length ? ` → ${res.next_steps[0]}` : "")
            + errText,
          );
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Özel ders taslakları oluşturulamadı");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleSeedPersonalChat = () => {
    if (!accountId) {
      setError("WhatsApp hesabı seçin.");
      return;
    }
    setConfirmState({
      title: "Sohbet açılış taslakları oluştur",
      description:
        "Hesap birimine göre PERSONAL şablonlar (veli + öğrenci, hızlı yanıt butonlu) "
        + "oluşturulacak. Meta onayından sonra Sohbetler’de kullanılır.",
      confirmLabel: "Taslakları oluştur",
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await seedPersonalChatTemplates({ channel_config_id: accountId });
          const errText = (res.errors || []).length ? ` Hatalar: ${res.errors.join("; ")}` : "";
          setMessage(
            (res.info || "Sohbet taslakları hazır.")
            + (res.next_steps?.length ? ` → ${res.next_steps[0]}` : "")
            + errText,
          );
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Sohbet taslakları oluşturulamadı");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleCreateAppFromEditing = async () => {
    if (!editing) return;
    if (editing.app_template_id) {
      setMessage(`Zaten bağlı: “${editing.app_template_name || "mesaj şablonu"}”.`);
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await createAppTemplateFromMeta(editing.id);
      setMessage(
        res.info
          || `Mesaj şablonu oluşturuldu: “${res.app_template?.name || ""}”.`,
      );
      if (res.meta_template) setEditing(res.meta_template);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Aktarım başarısız");
    } finally {
      setSaving(false);
    }
  };

  const handleCloneTarget = (target: WhatsAppMetaTemplateItem | null) => {
    if (!target) return;
    setCloneTarget(target);
    setCloneName(`${target.name}_v2`);
    setCloneError(null);
  };

  const submitClone = async (e: FormEvent) => {
    e.preventDefault();
    if (!cloneTarget) return;
    const cleaned = suggestMetaTemplateName(cloneName);
    if (!cleaned || !/^[a-z0-9_]+$/.test(cleaned)) {
      setCloneError("Yalnızca küçük harf, rakam ve alt çizgi (_) kullanın.");
      return;
    }
    setSaving(true);
    setCloneError(null);
    try {
      const clone = await cloneLocalMetaTemplate(cloneTarget.id, cleaned);
      setCloneTarget(null);
      setMessage("Kopya taslak oluşturuldu.");
      openEdit(clone);
      await load();
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : "Kopyalama başarısız");
    } finally {
      setSaving(false);
    }
  };

  const handleClone = () => handleCloneTarget(editing);

  const handleDelete = () => {
    if (!editing) return;
    if (editing.is_system_active) {
      const used = (editing.system_usages || []).map((u) => u.label).filter(Boolean).join(", ");
      setError(
        used
          ? `Bu şablon bildirimlerde kullanılıyor: ${used}. Önce Otomatik Bildirimler’den bağlantıyı kaldırın.`
          : "Bu şablon bildirimlerde kullanılıyor. Önce bağlantıyı kaldırın.",
      );
      return;
    }
    const pairNote = editing.app_template_id
      ? ` Bağlı mesaj şablonu (“${editing.app_template_name || "şablon"}”) de silinecek.`
      : "";
    setConfirmState({
      title: `“${editing.name}” silinsin mi?`,
      description: `Bu işlem geri alınamaz.${pairNote}`,
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        try {
          await deleteLocalMetaTemplate(editing.id, editing.status !== "DRAFT");
          forceCloseSheet();
          setEditing(null);
          setMessage("Şablon silindi.");
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Silme başarısız");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleBulkDelete = () => {
    const selected = templates.filter((t) => selectedIds.includes(t.id));
    if (!selected.length) return;
    const blocked = selected.filter((t) => t.is_system_active);
    const ready = selected.filter((t) => !t.is_system_active);
    const blockedLines = blocked.map((t) => {
      const used = (t.system_usages || []).map((u) => u.label).filter(Boolean).join(", ");
      return `• ${t.name}${used ? ` — ${used}` : ""}`;
    });
    if (!ready.length) {
      setError(
        `Seçilen şablonlar bildirimlerde kullanılıyor, silinemez: ${
          blocked.map((t) => t.name).join(", ")
        }.`,
      );
      return;
    }
    const pairCount = ready.filter((t) => t.app_template_id).length;
    const descParts = [
      `${ready.length} şablon silinecek.`,
      pairCount ? `${pairCount} bağlı mesaj şablonu da silinecek.` : "",
      blocked.length
        ? `Bildirimde kullanılan ${blocked.length} şablon atlanacak: ${blockedLines.join(" · ")}`
        : "",
    ].filter(Boolean);
    setConfirmState({
      title: "Seçili şablonları sil",
      description: descParts.join(" "),
      confirmLabel: `${ready.length} şablonu sil`,
      danger: true,
      onConfirm: async () => {
        setSaving(true);
        setError(null);
        setMessage(null);
        try {
          const res = await bulkDeleteLocalMetaTemplates(
            ready.map((t) => t.id),
            ready.some((t) => t.status !== "DRAFT"),
          );
          const skipped = [
            ...blocked.map((t) => t.name),
            ...res.blocked.map((t) => t.name),
          ];
          const parts = [`${res.deleted_count} şablon silindi.`];
          if (skipped.length) {
            parts.push(`Bildirimde kullanılanlar silinmedi: ${skipped.join(", ")}.`);
          }
          setMessage(parts.join(" "));
          if (res.blocked.length && !res.deleted_count) {
            setError(res.blocked.map((t) => t.reason).join(" "));
          }
          setSelectedIds([]);
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Toplu silme başarısız");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const insertVariable = (token: string) => {
    const next = insertIntoBody(form.body_named || "", token);
    setForm((f) => ({ ...f, body_named: next }));
  };

  const insertFooterVariable = (token: string) => {
    const el = footerRef.current;
    const current = form.footer_text || "";
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const { text, cursor } = insertAtCursor(current, start, end, token);
    if (text.length > FOOTER_MAX) {
      setError(`Alt bilgi en fazla ${FOOTER_MAX} karakter olabilir; değişken eklenemedi.`);
      return;
    }
    const next = text;
    const caret = cursor;
    setForm((f) => ({ ...f, footer_text: next }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };

  const buttonCounts = useMemo(() => {
    let qr = 0;
    let url = 0;
    let phone = 0;
    for (const b of form.buttons) {
      const t = (b.type || "").toUpperCase();
      if (t === "QUICK_REPLY") qr += 1;
      else if (t === "URL") url += 1;
      else if (t === "PHONE_NUMBER" || t === "PHONE") phone += 1;
    }
    return { total: form.buttons.length, qr, url, phone };
  }, [form.buttons]);

  const addButton = (type: MetaTemplateButton["type"]) => {
    setForm((f) => {
      if (f.buttons.length >= 10) return f;
      const urlCount = f.buttons.filter((b) => (b.type || "").toUpperCase() === "URL").length;
      const phoneCount = f.buttons.filter((b) => ["PHONE_NUMBER", "PHONE"].includes((b.type || "").toUpperCase())).length;
      if (type === "URL" && urlCount >= 2) return f;
      if ((type === "PHONE_NUMBER" || type === "PHONE") && phoneCount >= 1) return f;
      return {
        ...f,
        buttons: [...f.buttons, { type, text: type === "QUICK_REPLY" ? "Yanıt" : "Buton" }],
      };
    });
  };

  const updateButton = (idx: number, patch: Partial<MetaTemplateButton>) => {
    setForm((f) => ({
      ...f,
      buttons: f.buttons.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    }));
  };

  const removeButton = (idx: number) => {
    setForm((f) => ({ ...f, buttons: f.buttons.filter((_, i) => i !== idx) }));
  };

  const onHeaderMedia = async (file: File | null) => {
    if (!file || !accountId) return;
    const maxBytes = form.header.type === "IMAGE" ? 5 * 1024 * 1024 : form.header.type === "VIDEO" ? 16 * 1024 * 1024 : 100 * 1024 * 1024;
    if (file.size === 0 || file.size > maxBytes) {
      setError(file.size === 0 ? "Dosya boş olamaz." : `Dosya boyutu çok büyük (maks. ${Math.round(maxBytes / (1024 * 1024))} MB).`);
      return;
    }
    setSaving(true);
    try {
      const res = await uploadMetaTemplateExampleMedia(file, accountId);
      setForm((f) => ({
        ...f,
        header: { ...f.header, example_handle: res.example_handle },
      }));
      setMessage("Örnek medya yüklendi.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Medya yüklenemedi");
    } finally {
      setSaving(false);
    }
  };

  const locked = editing?.status === "APPROVED"
    || editing?.status === "PENDING"
    || editing?.status === "SUBMITTED";

  const previewSegments = useMemo(() => parseWhatsAppText(previewText), [previewText]);
  const usedVariables = useMemo(() => {
    const found = [...(form.body_named || "").matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    return Array.from(new Set(found));
  }, [form.body_named]);
  const exampleVars = usedVariables.filter((v) => v === "mesaj" || v === "aciklama" || v === "baslik");
  const footerVars = useMemo(() => {
    const found = [...(form.footer_text || "").matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    return Array.from(new Set(found));
  }, [form.footer_text]);
  const contentIssues = useMemo(
    () => templateContentIssues(form.body_named, form.header, form.footer_text),
    [form.body_named, form.header, form.footer_text],
  );

  const counts = useMemo(() => {
    const base = { total: templates.length, approved: 0, pending: 0, rejected: 0, draft: 0 };
    templates.forEach((t) => {
      if (t.status === "APPROVED") base.approved += 1;
      else if (t.status === "PENDING" || t.status === "SUBMITTED") base.pending += 1;
      else if (t.status === "REJECTED") base.rejected += 1;
      else if (t.status === "DRAFT") base.draft += 1;
    });
    return base;
  }, [templates]);

  const visibleTemplates = useMemo(() => {
    if (!statusFilter) return templates;
    return templates.filter((t) => (
      statusFilter === PENDING_ANY
        ? t.status === "PENDING" || t.status === "SUBMITTED"
        : t.status === statusFilter
    ));
  }, [templates, statusFilter]);

  const visibleIds = useMemo(() => visibleTemplates.map((t) => t.id), [visibleTemplates]);
  const selectedVisibleCount = selectedIds.filter((id) => visibleIds.includes(id)).length;
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;

  useEffect(() => {
    setPage(1);
  }, [accountId, categoryFilter, statusFilter, groupFilter, languageFilter, debouncedSearch]);

  const totalPages = Math.max(1, Math.ceil(visibleTemplates.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedTemplates = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return visibleTemplates.slice(start, start + PAGE_SIZE);
  }, [visibleTemplates, safePage]);

  const inspectedTemplate = useMemo(() => {
    if (!visibleTemplates.length) return null;
    return (
      visibleTemplates.find((t) => t.id === inspectedId)
      || pagedTemplates[0]
      || visibleTemplates[0]
    );
  }, [visibleTemplates, pagedTemplates, inspectedId]);

  const langCount = useMemo(
    () => new Set(templates.map((t) => t.language || "tr")).size,
    [templates],
  );
  const approvalPct = counts.total > 0 ? Math.round((counts.approved / counts.total) * 100) : 0;

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      if (allVisibleSelected) return prev.filter((id) => !visibleIds.includes(id));
      return Array.from(new Set([...prev, ...visibleIds]));
    });
  };

  const groupLabelOf = (key: string) =>
    templateGroups.find((g) => g.key === key)?.label || key;

  const activeFilters = [
    statusFilter && {
      key: "status",
      label: STATUS_SELECT_OPTIONS.find(([k]) => k === statusFilter)?.[1] || statusFilter,
      clear: () => setStatusFilter(""),
    },
    categoryFilter && {
      key: "category",
      label: CATEGORY_LABELS[categoryFilter] || categoryFilter,
      clear: () => setCategoryFilter(""),
    },
    groupFilter && {
      key: "group",
      label: groupLabelOf(groupFilter),
      clear: () => setGroupFilter(""),
    },
    languageFilter && {
      key: "language",
      label: LANGUAGE_LABELS[languageFilter] || languageFilter,
      clear: () => setLanguageFilter(""),
    },
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];

  const clearFilters = () => {
    setStatusFilter("");
    setCategoryFilter("");
    setGroupFilter("");
    setLanguageFilter("");
    setSearch("");
  };

  const tools: { key: string; title: string; desc: string; onClick: () => void }[] = [
    {
      key: "sync",
      title: "Meta’dan güncelle",
      desc: "Meta’daki şablonları çeker; silinenleri taslağa alır.",
      onClick: handleSync,
    },
    {
      key: "import",
      title: "Uygulamaya aktar",
      desc: "Eşleşmeyen Meta şablonlarını uygulama şablonlarına kopyalar.",
      onClick: handleImportAppTemplates,
    },
    {
      key: "personal",
      title: "Sohbet taslakları",
      desc: "Personel–veli/öğrenci sohbet açılış PERSONAL şablonları.",
      onClick: handleSeedPersonalChat,
    },
    {
      key: "schedule",
      title: "Sınıf / Öğretmen Programı",
      desc: "Veli, öğrenci ve öğretmen DOCUMENT şablonları + LMS eşleri.",
      onClick: handleSeedAcademicSchedule,
    },
    {
      key: "sozlesme",
      title: "Kayıt sözleşmesi taslağı",
      desc: "ogrenci_kayit_sozlesme_personel şablonu ve bağlaması.",
      onClick: handleSeedKayitSozlesme,
    },
    {
      key: "ozel_ders",
      title: "Özel ders taslakları",
      desc: "Öğretmen/öğrenci gelmedi, telafi, iptal, işlendi (6 Meta + LMS).",
      onClick: handleSeedOzelDers,
    },
    {
      key: "duyuru",
      title: "Toplu mesaj taslakları",
      desc: "Duyuru · hatırlatma · bilgilendirme (metin / görsel / PDF).",
      onClick: handleSeedDuyuruTemplates,
    },
  ];

  const accountSelectOptions = useMemo(
    () => [
      { value: "", label: "Hesap seçin" },
      ...accounts.map((a) => ({ value: a.id, label: a.name || a.display_phone || a.id })),
    ],
    [accounts],
  );
  const statusSelectOptions = useMemo(
    () => STATUS_SELECT_OPTIONS.map(([value, label]) => ({ value, label })),
    [],
  );
  const categorySelectOptions = useMemo(
    () => [
      { value: "", label: "Tüm kategoriler" },
      { value: "UTILITY", label: "Bilgilendirme" },
      { value: "MARKETING", label: "Pazarlama" },
      { value: "AUTHENTICATION", label: "Doğrulama" },
    ],
    [],
  );
  const groupSelectOptions = useMemo(
    () => [
      { value: "", label: "Tüm gruplar" },
      ...templateGroups.map((group) => ({ value: group.key, label: group.label })),
    ],
    [templateGroups],
  );
  const languageSelectOptions = useMemo(
    () => [
      { value: "", label: "Tüm diller" },
      { value: "tr", label: "Türkçe" },
      { value: "en", label: "English" },
      { value: "en_US", label: "English (US)" },
    ],
    [],
  );
  const formLangOptions = useMemo(
    () => [
      { value: "tr", label: "Türkçe (tr)" },
      { value: "en", label: "English (en)" },
      { value: "en_US", label: "English US (en_US)" },
    ],
    [],
  );
  const formCategoryOptions = useMemo(
    () => [
      { value: "UTILITY", label: "Bilgilendirme (Utility)" },
      { value: "MARKETING", label: "Pazarlama (Marketing)" },
      { value: "AUTHENTICATION", label: "Doğrulama (Authentication)" },
    ],
    [],
  );
  const formGroupOptions = useMemo(
    () => [
      { value: "", label: "Genel" },
      ...templateGroups.map((group) => ({ value: group.key, label: group.label })),
    ],
    [templateGroups],
  );
  const formUsageOptions = useMemo(
    () => (Object.keys(META_TEMPLATE_USAGE_LABELS) as MetaTemplateUsage[]).map((scope) => ({
      value: scope,
      label: META_TEMPLATE_USAGE_LABELS[scope],
    })),
    [],
  );
  const formCampaignAudienceOptions = useMemo(
    () => [
      { value: "veli", label: "Veli" },
      { value: "ogrenci", label: "Öğrenci" },
      { value: "personel", label: "Personel" },
      { value: "genel", label: "Genel (tüm kitleler)" },
    ],
    [],
  );
  const formHeaderTypeOptions = useMemo(
    () => [
      { value: "NONE", label: "Yok" },
      { value: "TEXT", label: "Metin" },
      { value: "IMAGE", label: "Görsel" },
      { value: "VIDEO", label: "Video" },
      { value: "DOCUMENT", label: "Belge" },
    ],
    [],
  );

  const now = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  const headerIssues = contentIssues.filter((i) => i.toLocaleLowerCase("tr").includes("başlık"));

  const topBarActions = (
    <>
      <div className="ts-account-box">
        <AuraSelect
          value={accountId}
          options={accountSelectOptions}
          ariaLabel="WhatsApp hesabı"
          size="sm"
          onChange={setAccountId}
        />
      </div>
      <button
        type="button"
        className="ts-btn is-icon"
        onClick={handleSync}
        disabled={saving || !accountId}
        title="Meta'dan şablonları güncelle"
        aria-label="Meta ile senkronize et"
      >
        <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      <div className="ts-menu" ref={toolsRef}>
        <button
          type="button"
          className="ts-btn is-icon"
          onClick={() => setToolsOpen((v) => !v)}
          disabled={!accountId || saving}
          aria-expanded={toolsOpen}
          aria-haspopup="menu"
          aria-label="Kurulum ve hazır paketler"
          title="Kurulum ve hazır paketler"
        >
          <MoreVertical size={16} strokeWidth={2} aria-hidden="true" />
        </button>
        {toolsOpen && (
          <div className="ts-menu-panel" role="menu">
            <div className="ts-menu-label">Kurulum &amp; Hazır Paketler</div>
            {tools
              .filter((t) => t.key !== "sync")
              .map((tool, i) => (
                <div key={tool.key}>
                  {i === 1 && <div className="ts-menu-sep" />}
                  <button
                    type="button"
                    className="ts-menu-item"
                    role="menuitem"
                    disabled={saving}
                    onClick={() => {
                      setToolsOpen(false);
                      tool.onClick();
                    }}
                  >
                    <strong>{tool.title}</strong>
                    <span>{tool.desc}</span>
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>
      <button
        type="button"
        className="ts-btn is-primary"
        onClick={openCreate}
        disabled={!accountId}
      >
        <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
        <span>Yeni şablon</span>
      </button>
    </>
  );

  return (
    <div className="ts-body">
      {hubActionsSlot ? createPortal(topBarActions, hubActionsSlot) : (
        <div className="ts-topbar-actions" style={{ paddingBottom: 0 }}>
          {topBarActions}
        </div>
      )}

      {(error || message) && (
        <>
          {error && (
            <div className="ts-alert is-danger" role="alert">
              <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
              <button type="button" className="ts-alert-x" onClick={() => setError(null)} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>
          )}
          {message && (
            <div className="ts-alert is-success" role="status">
              <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
              <span>{message}</span>
              <button type="button" className="ts-alert-x" onClick={() => setMessage(null)} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>
          )}
        </>
      )}

      {/* Single compact inline KPI / status filter strip (no duplicate chips!) */}
      <div className="ts-kpi-strip">
        <div className="ts-kpi-items" role="group" aria-label="Şablon durum özeti ve filtresi">
          <button
            type="button"
            className={`ts-kpi-item${statusFilter === "" ? " is-active" : ""}`}
            aria-pressed={statusFilter === ""}
            onClick={() => setStatusFilter("")}
          >
            <strong>{counts.total.toLocaleString("tr-TR")}</strong>
            <span>Toplam</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ts-kpi-item is-ok${statusFilter === "APPROVED" ? " is-active" : ""}`}
            aria-pressed={statusFilter === "APPROVED"}
            onClick={() => setStatusFilter("APPROVED")}
          >
            <strong>{counts.approved.toLocaleString("tr-TR")}</strong>
            <span>Onaylı</span>
            <span className="ts-kpi-pct">%{approvalPct}</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ts-kpi-item is-warn${statusFilter === PENDING_ANY ? " is-active" : ""}`}
            aria-pressed={statusFilter === PENDING_ANY}
            onClick={() => setStatusFilter(PENDING_ANY)}
          >
            <strong>{counts.pending.toLocaleString("tr-TR")}</strong>
            <span>İncelemede</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ts-kpi-item is-danger${statusFilter === "REJECTED" ? " is-active" : ""}`}
            aria-pressed={statusFilter === "REJECTED"}
            onClick={() => setStatusFilter("REJECTED")}
          >
            <strong>{counts.rejected.toLocaleString("tr-TR")}</strong>
            <span>Reddedilen</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ts-kpi-item${statusFilter === "DRAFT" ? " is-active" : ""}`}
            aria-pressed={statusFilter === "DRAFT"}
            onClick={() => setStatusFilter("DRAFT")}
          >
            <strong>{counts.draft.toLocaleString("tr-TR")}</strong>
            <span>Taslak</span>
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {accountId && sharedWabaCount > 1 && (
            <span
              className="ts-waba-badge"
              title="Aynı WABA'daki hesaplarda şablonlar ortak listelenir; senkron tüm hesaplara yazılır."
            >
              <Link2 size={12} strokeWidth={2.2} aria-hidden="true" />
              <span>Ortak WABA · {sharedWabaCount}</span>
            </span>
          )}
          {counts.rejected > 0 && statusFilter !== "REJECTED" && (
            <button
              type="button"
              className="ts-reject-pill"
              onClick={() => setStatusFilter("REJECTED")}
            >
              <AlertCircle size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{counts.rejected} reddedilen — İncele</span>
            </button>
          )}
        </div>
      </div>

      {/* Single clean search & filter bar */}
      <div className="ts-filterbar">
        <label className="ts-search">
          <span className="ts-search-icon" aria-hidden="true">
            <Search size={15} strokeWidth={2} />
          </span>
          <input
            type="search"
            placeholder="Şablon adı veya içerik ara…"
            aria-label="Şablon ara"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="ts-filter-select">
          <AuraSelect
            value={categoryFilter}
            options={categorySelectOptions}
            ariaLabel="Kategori filtresi"
            size="sm"
            onChange={setCategoryFilter}
          />
        </div>
        <div className="ts-filter-select">
          <AuraSelect
            value={groupFilter}
            options={groupSelectOptions}
            ariaLabel="Grup filtresi"
            size="sm"
            onChange={setGroupFilter}
          />
        </div>
        <div className="ts-filter-select">
          <AuraSelect
            value={languageFilter}
            options={languageSelectOptions}
            ariaLabel="Dil filtresi"
            size="sm"
            onChange={setLanguageFilter}
          />
        </div>
        {(activeFilters.length > 0 || search) && (
          <button type="button" className="ts-clear-link" onClick={clearFilters}>
            Temizle
          </button>
        )}
      </div>

      {/* Contextual bulk bar — ONLY shown when >= 1 row selected */}
      {selectedIds.length > 0 && (
        <div className="ts-bulkbar" role="status">
          <span>{selectedIds.length.toLocaleString("tr-TR")} şablon seçildi</span>
          <div className="ts-bulkbar-actions">
            <button type="button" className="ts-btn is-sm" onClick={() => setSelectedIds([])}>
              Seçimi temizle
            </button>
            <button
              type="button"
              className="ts-btn is-sm is-danger"
              disabled={saving}
              onClick={() => void handleBulkDelete()}
            >
              <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
              <span>Seçilenleri sil</span>
            </button>
          </div>
        </div>
      )}

      {!accountId && !loading ? (
        <div className="ts-empty">
          <span className="ts-empty-icon" aria-hidden="true">
            <Smartphone size={22} strokeWidth={1.8} />
          </span>
          <h3>WhatsApp hesabı seçin</h3>
          <p>Üst çubuktan bir WhatsApp Business hesabı seçtiğinizde şablonlar listelenir.</p>
        </div>
      ) : loading ? (
        <div className="ts-skeleton-rows" aria-busy="true" aria-label="Yükleniyor">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="ts-skel-row" />
          ))}
        </div>
      ) : !visibleTemplates.length ? (
        <div className="ts-empty">
          <span className="ts-empty-icon" aria-hidden="true">
            {activeFilters.length || search ? <Search size={22} strokeWidth={1.8} /> : <Sparkles size={22} strokeWidth={1.8} />}
          </span>
          <h3>{activeFilters.length || search ? "Sonuç bulunamadı" : "Henüz şablon yok"}</h3>
          <p>
            {activeFilters.length || search
              ? "Filtreleri temizleyip yeniden deneyin ya da yeni bir şablon oluşturun."
              : "Yeni şablon oluşturun veya Meta hesabınızdaki mevcut şablonları senkronize edin."}
          </p>
          <div className="ts-empty-actions">
            {(activeFilters.length || search) && (
              <button type="button" className="ts-btn" onClick={clearFilters}>
                Filtreleri temizle
              </button>
            )}
            <button type="button" className="ts-btn" onClick={handleSync} disabled={saving || !accountId}>
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
              <span>Senkronize et</span>
            </button>
            <button type="button" className="ts-btn is-primary" onClick={openCreate} disabled={!accountId}>
              <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
              <span>Yeni şablon</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="ts-workspace">
          <div className="ts-master">
            <div className="ts-table-wrap">
              <table className="ts-table">
                <thead>
                  <tr>
                    <th scope="col" className="ts-td-check">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="Görünen şablonların tümünü seç"
                      />
                    </th>
                    <th scope="col">Şablon</th>
                    <th scope="col">Durum</th>
                    <th scope="col">Değ.</th>
                    <th scope="col">Tarih</th>
                    <th scope="col" className="is-right">İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedTemplates.map((t) => {
                    const tone = STATUS_TONE[t.status] || "is-draft";
                    const picked = selectedIds.includes(t.id);
                    const isSelected = inspectedTemplate?.id === t.id;
                    const displayTitle = humanizeTemplateTitle(t.name, t.system_usages);
                    const varCount = extractTemplateVariables(
                      `${(t.header_json as MetaTemplateHeader)?.text || ""}\n${t.body_named || ""}\n${t.footer_text || ""}`,
                    ).length;
                    const dateText = t.approved_at
                      ? new Date(t.approved_at).toLocaleDateString("tr-TR", {
                          day: "2-digit",
                          month: "short",
                        })
                      : t.updated_at
                        ? new Date(t.updated_at).toLocaleDateString("tr-TR", {
                            day: "2-digit",
                            month: "short",
                          })
                        : "—";
                    return (
                      <tr
                        key={t.id}
                        tabIndex={0}
                        aria-selected={isSelected}
                        className={isSelected ? "is-selected" : ""}
                        onClick={() => setInspectedId(t.id)}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setInspectedId(t.id); } }}
                      >
                        <td className="ts-td-check" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={picked}
                            title={t.is_system_active ? "Bildirimde kullanılıyor — silinemez" : "Seç"}
                            aria-label={`${t.name} seç`}
                            onChange={() => toggleSelected(t.id)}
                          />
                        </td>
                        <td>
                          <div className="ts-title-cell">
                            <span className="ts-row-title">{displayTitle}</span>
                            {t.status === "REJECTED" && t.rejected_reason ? (
                              <span className="ts-row-sub is-danger" title={t.rejected_reason}>
                                {t.rejected_reason}
                              </span>
                            ) : (
                              <span className="ts-row-sub is-mono" title={t.name}>
                                {t.name} · {CATEGORY_LABELS[t.meta_category] || t.meta_category} · {t.language}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={`ts-badge ${tone}`}>
                            <span className="ts-badge-dot" aria-hidden="true" />
                            {t.status_label || STATUS_LABELS[t.status] || t.status}
                          </span>
                        </td>
                        <td>
                          <span className="ts-var-chip" title={`${varCount} değişken`}>
                            {varCount}
                          </span>
                        </td>
                        <td>
                          <span className="ts-num">{dateText}</span>
                        </td>
                        <td className="is-right" onClick={(e) => e.stopPropagation()}>
                          <div className="ts-row-acts">
                            {t.status === "REJECTED" && (
                              <button
                                type="button"
                                className="ts-icon-act is-primary"
                                title="Kopyala ve düzelt"
                                aria-label={`${t.name} kopyala`}
                                onClick={() => void handleCloneTarget(t)}
                              >
                                <Copy size={15} strokeWidth={2} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="ts-icon-act"
                              title="Stüdyoda aç"
                              aria-label={`${t.name} düzenle`}
                              onClick={() => openEdit(t)}
                            >
                              <FilePenLine size={15} strokeWidth={2} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile touch cards (<768px) */}
            <div className="ts-mobile-cards">
              {pagedTemplates.map((t) => {
                const tone = STATUS_TONE[t.status] || "is-draft";
                const picked = selectedIds.includes(t.id);
                const displayTitle = humanizeTemplateTitle(t.name, t.system_usages);
                const varCount = extractTemplateVariables(
                  `${(t.header_json as MetaTemplateHeader)?.text || ""}\n${t.body_named || ""}\n${t.footer_text || ""}`,
                ).length;
                return (
                  <article
                    key={t.id}
                    className={`ts-mcard${t.status === "REJECTED" ? " is-rejected" : ""}${picked ? " is-picked" : ""}`}
                  >
                    <div className="ts-mcard-head">
                      <div className="ts-mcard-title-wrap">
                        <span className="ts-mcard-title">{displayTitle}</span>
                        <span className="ts-mcard-slug">
                          {CATEGORY_LABELS[t.meta_category] || t.meta_category} · {t.language} · {varCount} değişken
                        </span>
                      </div>
                      <span className={`ts-badge ${tone}`}>
                        <span className="ts-badge-dot" aria-hidden="true" />
                        {t.status_label || STATUS_LABELS[t.status] || t.status}
                      </span>
                    </div>
                    {t.status === "REJECTED" && t.rejected_reason ? (
                      <p className="ts-mcard-error">{t.rejected_reason}</p>
                    ) : (
                      <div className="ts-mcard-body">
                        <p className="ts-mcard-body-text">
                          {formatTemplatePlainPreview(t.body_named || "") || "İçerik önizlemesi yok"}
                        </p>
                      </div>
                    )}
                    <div className="ts-mcard-foot">
                      <label className="ts-check">
                        <input
                          type="checkbox"
                          checked={picked}
                          onChange={() => toggleSelected(t.id)}
                          aria-label={`${t.name} seç`}
                        />
                        <span className="ts-num">Seç</span>
                      </label>
                      <button
                        type="button"
                        className="ts-mcard-cta"
                        onClick={() => openEdit(t)}
                      >
                        <span>{t.status === "REJECTED" ? "Düzelt" : "Aç"}</span>
                        <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {visibleTemplates.length > PAGE_SIZE && (
              <div className="ts-pagination">
                <span className="ts-page-info">
                  {visibleTemplates.length.toLocaleString("tr-TR")} şablondan{" "}
                  {((safePage - 1) * PAGE_SIZE + 1).toLocaleString("tr-TR")}–
                  {Math.min(safePage * PAGE_SIZE, visibleTemplates.length).toLocaleString("tr-TR")}
                </span>
                <div className="ts-page-btns">
                  <button
                    type="button"
                    className="ts-page-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Önceki
                  </button>
                  {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                    .filter((n) => n === 1 || n === totalPages || Math.abs(n - safePage) <= 1)
                    .map((n, i, arr) => (
                      <span key={n} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        {i > 0 && arr[i - 1] < n - 1 && (
                          <span className="ts-page-info" style={{ padding: "0 2px" }}>…</span>
                        )}
                        <button
                          type="button"
                          aria-current={n === safePage ? "page" : undefined}
                          className={`ts-page-btn${n === safePage ? " is-active" : ""}`}
                          onClick={() => setPage(n)}
                        >
                          {n}
                        </button>
                      </span>
                    ))}
                  <button
                    type="button"
                    className="ts-page-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Sonraki
                  </button>
                </div>
              </div>
            )}
          </div>

          {inspectedTemplate && (
            <TemplateInspectorPanel
              kicker="Canlı Önizleme"
              title={inspectedTemplate.name}
              subtitle={`${CATEGORY_LABELS[inspectedTemplate.meta_category] || inspectedTemplate.meta_category} · ${LANGUAGE_LABELS[inspectedTemplate.language] || inspectedTemplate.language}`}
              statusLabel={inspectedTemplate.status_label || STATUS_LABELS[inspectedTemplate.status] || inspectedTemplate.status}
              statusTone={
                (STATUS_TONE[inspectedTemplate.status] || "is-draft") as
                  | "is-approved"
                  | "is-pending"
                  | "is-rejected"
                  | "is-draft"
                  | "is-disabled"
              }
              headerType={(inspectedTemplate.header_json as MetaTemplateHeader)?.type}
              headerText={(inspectedTemplate.header_json as MetaTemplateHeader)?.text}
              bodyText={inspectedTemplate.body_named || ""}
              footerText={inspectedTemplate.footer_text || ""}
              buttons={(inspectedTemplate.buttons_json as MetaTemplateButton[]) || []}
              previewContext={livePreviewContext}
              rejectReason={inspectedTemplate.status === "REJECTED" ? inspectedTemplate.rejected_reason || "" : ""}
              rejectDetail={inspectedTemplate.status === "REJECTED" ? inspectedTemplate.rejected_detail || "" : ""}
              usageLabel={
                inspectedTemplate.is_system_active && inspectedTemplate.system_usages?.length
                  ? dedupeUsageLabels(inspectedTemplate.system_usages).join(" · ")
                  : ""
              }
              stats={[
                { label: "Gönderim", value: (inspectedTemplate.usage_count ?? 0).toLocaleString("tr-TR") },
                { label: "Uygulama Eşi", value: inspectedTemplate.app_template_id ? "Bağlı" : "Yok" },
                {
                  label: "Güncelleme",
                  value: inspectedTemplate.updated_at
                    ? new Date(inspectedTemplate.updated_at).toLocaleDateString("tr-TR", {
                        day: "2-digit",
                        month: "short",
                      })
                    : "—",
                },
              ]}
              actions={
                <>
                  <button
                    type="button"
                    className="ts-btn is-primary"
                    onClick={() => openEdit(inspectedTemplate)}
                  >
                    <FilePenLine size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{inspectedTemplate.status === "APPROVED" ? "Stüdyoda aç" : "Düzenle"}</span>
                  </button>
                  <button
                    type="button"
                    className="ts-btn"
                    disabled={saving}
                    onClick={() => void handleCloneTarget(inspectedTemplate)}
                  >
                    <Copy size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Kopyala</span>
                  </button>
                </>
              }
            />
          )}
        </div>
      )}

      {/* FULL-SCREEN 2-COLUMN TEMPLATE STUDIO */}
      {sheetOpen && (
        <div
          className="ts-studio"
          data-pane={pane}
          role="dialog"
          aria-modal="true"
          aria-labelledby="meta-studio-title"
        >
          <form className="ts-studio-form" onSubmit={handleSave}>
            <header className="ts-studio-head">
              <div className="ts-studio-head-left">
                <button type="button" className="ts-studio-back" onClick={closeSheet} disabled={saving}>
                  <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
                  <span>Listeye dön</span>
                </button>
                <div className="ts-studio-title-wrap">
                  <div className="ts-studio-title-row">
                    <h2 id="meta-studio-title" className="ts-studio-title">
                      {editing ? humanizeTemplateTitle(editing.name, editing.system_usages) : "Yeni Meta Şablonu"}
                    </h2>
                    {editing && (
                      <span className={`ts-badge ${STATUS_TONE[editing.status] || "is-draft"}`}>
                        <span className="ts-badge-dot" aria-hidden="true" />
                        {STATUS_LABELS[editing.status] || editing.status}
                      </span>
                    )}
                  </div>
                  {editing && (
                    <span className="ts-studio-sub">
                      {editing.name} · {CATEGORY_LABELS[editing.meta_category] || editing.meta_category} · {LANGUAGE_LABELS[editing.language] || editing.language}
                    </span>
                  )}
                </div>
              </div>

              <div className="ts-studio-head-actions">
                {editing ? (
                  <>
                    <button type="submit" className={locked ? "ts-btn is-primary" : "ts-btn"} disabled={saving}>
                      {saving ? "Kaydediliyor…" : locked ? "Yerel alanları kaydet" : "Taslağı kaydet"}
                    </button>
                    {(editing.status === "DRAFT" || editing.status === "REJECTED") && (
                      <button
                        type="button"
                        className="ts-btn is-primary"
                        disabled={saving || contentIssues.length > 0}
                        title={contentIssues.length > 0 ? contentIssues.join(" ") : undefined}
                        onClick={() => {
                          void (async () => {
                            if (!locked) {
                              setSaving(true);
                              setError(null);
                              try {
                                const saved = await updateLocalMetaTemplate(editing.id, payload());
                                setEditing(saved);
                                const submitted = saved.status === "REJECTED"
                                  ? await resubmitLocalMetaTemplate(saved.id)
                                  : await submitLocalMetaTemplate(saved.id);
                                setEditing(submitted);
                                setMessage("Değişiklikler kaydedildi ve Meta onayına gönderildi.");
                                await load();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : "Gönderim başarısız");
                              } finally {
                                setSaving(false);
                              }
                            } else {
                              await runAction(
                                "Meta'ya gönderildi",
                                () => (editing.status === "REJECTED"
                                  ? resubmitLocalMetaTemplate(editing.id)
                                  : submitLocalMetaTemplate(editing.id)),
                              );
                            }
                          })();
                        }}
                      >
                        <Send size={14} strokeWidth={2} aria-hidden="true" />
                        <span>{editing.status === "REJECTED" ? "Yeniden onaya gönder" : "Meta onayına gönder"}</span>
                      </button>
                    )}
                  </>
                ) : (
                  <button type="submit" className="ts-btn is-primary" disabled={saving}>
                    {saving ? "Kaydediliyor…" : "Taslağı oluştur"}
                  </button>
                )}
              </div>
            </header>

            <div className="ts-studio-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={pane === "edit"}
                className={pane === "edit" ? "is-active" : ""}
                onClick={() => setPane("edit")}
              >
                Düzenle
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={pane === "preview"}
                className={pane === "preview" ? "is-active" : ""}
                onClick={() => setPane("preview")}
              >
                Önizleme
              </button>
            </div>

            <div className="ts-studio-scroll">
              <div className="ts-studio-grid">
                <div className="ts-studio-main">
                  {editing?.status === "REJECTED" && (
                    <div className="ts-note is-danger" role="alert">
                      <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
                      <div>
                        <strong>Meta reddetti: {editing.rejected_reason || "—"}</strong>
                        {editing.rejected_detail && <p style={{ margin: "3px 0 0" }}>{editing.rejected_detail}</p>}
                      </div>
                    </div>
                  )}

                  {locked && (
                    <div className="ts-note is-warn">
                      <Lock size={14} strokeWidth={2} aria-hidden="true" />
                      <span>
                        Onaylı / incelemedeki şablon içeriği kilitlidir. Değiştirmek için{" "}
                        <strong>Kopyala</strong> ile yeni sürüm oluşturun.
                      </span>
                    </div>
                  )}

                  {(error || message) && (
                    <>
                      {error && <div className="ts-note is-danger" role="alert">{error}</div>}
                      {message && <div className="ts-note is-ok" role="status">{message}</div>}
                    </>
                  )}

                  <section className="ts-card">
                    <div className="ts-card-head">
                      <span className="ts-card-head-left">
                        <Tag size={14} strokeWidth={2} aria-hidden="true" />
                        1. Temel Bilgiler ve Kategori
                      </span>
                    </div>
                    <div className="ts-card-body">
                      <div className="ts-row-2">
                        <div className="ts-field">
                          <label className="ts-label" htmlFor="meta-name">Şablon adı</label>
                          <input
                            id="meta-name"
                            className="ts-input is-mono"
                            maxLength={512}
                            value={form.name}
                            disabled={!!editing || locked}
                            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                            onBlur={() => {
                              if (!editing && !locked && form.name) {
                                const slug = suggestMetaTemplateName(form.name);
                                if (slug && slug !== form.name) {
                                  setForm((f) => ({ ...f, name: slug }));
                                }
                              }
                            }}
                            placeholder="hosgeldin_mesaji"
                            required
                          />
                          {!editing && !locked && form.name && suggestMetaTemplateName(form.name) !== form.name && (
                            <span className="ts-hint" style={{ marginTop: 4 }}>
                              Meta adı önerisi: <code>{suggestMetaTemplateName(form.name)}</code> (odak dışına çıkınca otomatik dönüşür)
                            </span>
                          )}
                        </div>
                        <div className="ts-field">
                          <span className="ts-label">Dil</span>
                          <AuraSelect
                            id="meta-lang"
                            value={form.language}
                            options={formLangOptions}
                            disabled={locked}
                            ariaLabel="Dil"
                            size="sm"
                            onChange={(val) => setForm((f) => ({ ...f, language: val }))}
                          />
                        </div>
                      </div>

                      <div className="ts-field">
                        <span className="ts-label" id="meta-cat-lbl">Meta şablon kategorisi</span>
                        <div className="ts-cat-grid" role="radiogroup" aria-labelledby="meta-cat-lbl">
                          {CATEGORY_CARDS.map((card) => (
                            <button
                              key={card.value}
                              type="button"
                              role="radio"
                              aria-checked={form.meta_category === card.value}
                              disabled={locked}
                              className={`ts-cat-card${form.meta_category === card.value ? " is-active" : ""}`}
                              onClick={() => setForm((f) => ({ ...f, meta_category: card.value }))}
                            >
                              <strong className="ts-tab-full">{card.title}</strong>
                              <strong className="ts-tab-short">{card.shortTitle}</strong>
                              <span>{card.desc}</span>
                            </button>
                          ))}
                        </div>
                        <p className="ts-hint ts-cat-active-desc">
                          {CATEGORY_CARDS.find((c) => c.value === form.meta_category)?.desc}
                        </p>
                      </div>

                      {!editing && (
                        <NotificationEventPicker
                          catalog={eventCatalog}
                          eventKey={bindContext?.eventKey}
                          recipient={bindContext?.recipient}
                          onSelect={(selection) => applyEventSelection(selection, true)}
                        />
                      )}

                      <div className="ts-row-2">
                        <div className="ts-field">
                          <span className="ts-label">Şablon grubu</span>
                          <AuraSelect
                            id="meta-group"
                            value={form.template_group || ""}
                            options={formGroupOptions}
                            ariaLabel="Şablon grubu"
                            size="sm"
                            onChange={(val) => setForm((f) => ({ ...f, template_group: val }))}
                          />
                        </div>
                        <div className="ts-field">
                          <span className="ts-label">Kullanım alanı</span>
                          <AuraSelect
                            id="meta-usage"
                            value={form.usage_scope}
                            options={formUsageOptions}
                            ariaLabel="Kullanım alanı"
                            size="sm"
                            onChange={(val) => setForm((f) => {
                              const usage_scope = val as MetaTemplateUsage;
                              return {
                                ...f,
                                usage_scope,
                                campaign_audience: usage_scope === "CAMPAIGN"
                                  ? (f.campaign_audience || "genel")
                                  : f.campaign_audience,
                              };
                            })}
                          />
                        </div>
                      </div>

                      {form.usage_scope === "CAMPAIGN" && (
                        <div className="ts-field">
                          <span className="ts-label">Toplu gönderim kitlesi</span>
                          <AuraSelect
                            id="meta-camp-aud"
                            value={form.campaign_audience || "genel"}
                            options={formCampaignAudienceOptions}
                            ariaLabel="Toplu gönderim kitlesi"
                            size="sm"
                            onChange={(val) => setForm((f) => ({ ...f, campaign_audience: val }))}
                          />
                        </div>
                      )}

                      {!editing && (
                        <>
                          <label className="ts-check">
                            <input
                              type="checkbox"
                              checked={!!form.also_create_app_template}
                              onChange={(e) => setForm((f) => ({
                                ...f,
                                also_create_app_template: e.target.checked,
                              }))}
                            />
                            <span>Aynı metinle uygulama şablonu da oluştur</span>
                          </label>
                          {form.also_create_app_template && (
                            <div className="ts-field">
                              <label className="ts-label" htmlFor="meta-app-name">Uygulama şablon adı</label>
                              <input
                                id="meta-app-name"
                                className="ts-input"
                                maxLength={200}
                                value={form.app_template_name}
                                onChange={(e) => setForm((f) => ({ ...f, app_template_name: e.target.value }))}
                                placeholder="Otomatik üretilir"
                              />
                            </div>
                          )}
                          {bindContext && (
                            <label className="ts-check">
                              <input
                                type="checkbox"
                                checked={!!bindContext.bind}
                                onChange={(e) => setBindContext((prev) => (
                                  prev ? { ...prev, bind: e.target.checked } : prev
                                ))}
                              />
                              <span>
                                Kaydedince olaya bağla <small>{bindContext.eventKey}</small>
                              </span>
                            </label>
                          )}
                        </>
                      )}
                    </div>
                  </section>

                  <section className="ts-card">
                    <div className="ts-card-head">
                      <span className="ts-card-head-left">
                        <MessageSquareText size={14} strokeWidth={2} aria-hidden="true" />
                        2. Mesaj İçeriği ve Değişkenler
                      </span>
                      <span className="ts-num">{(form.body_named || "").length} / 1024</span>
                    </div>
                    <div className="ts-card-body">
                      <MessageComposer
                        id="meta-body"
                        value={createComposerState(form.body_named)}
                        onChange={(state: ComposerState) => setForm((f) => ({ ...f, body_named: state.text }))}
                        showPreview={false}
                        maxLength={1024}
                        disabled={locked}
                        placeholder="Merhaba {{veli_ad}}, {{ogrenci_ad}} için bilgilendirme…"
                        onTextareaMount={setBodyNode}
                      />
                      {contentIssues.length > 0 && (
                        <div className="ts-note is-warn">
                          <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
                          <div>
                            <strong>Meta red riski</strong>
                            <ul>{contentIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
                          </div>
                        </div>
                      )}
                      {!locked && (
                        <TemplateVariablePanel
                          onInsert={insertVariable}
                          category={form.template_group || undefined}
                        />
                      )}
                      {exampleVars.length > 0 && (
                        <div className="ts-field">
                          <span className="ts-label">Meta onay örneği</span>
                          {exampleVars.map((key) => (
                            <label key={key} className="ts-field" style={{ marginTop: 6 }}>
                              <span className="ts-label">
                                {TEMPLATE_VARIABLES.find((item) => item.key === key)?.label || key}{" "}
                                <code>{`{{${key}}}`}</code>
                              </span>
                              <textarea
                                className="ts-textarea"
                                rows={2}
                                disabled={locked}
                                value={form.example_values[key] || ""}
                                onChange={(e) => setForm((f) => ({
                                  ...f,
                                  example_values: { ...f.example_values, [key]: e.target.value },
                                }))}
                                placeholder="Örnek değer"
                              />
                            </label>
                          ))}
                        </div>
                      )}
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
                            id="meta-header-type"
                            value={form.header.type || "NONE"}
                            options={formHeaderTypeOptions}
                            disabled={locked}
                            ariaLabel="Başlık türü"
                            size="sm"
                            onChange={(val) => setForm((f) => ({ ...f, header: { ...f.header, type: val } }))}
                          />
                        </div>
                        {form.header.type === "TEXT" && (
                          <div className="ts-field">
                            <label className="ts-label" htmlFor="meta-header-text">Başlık metni</label>
                            <input
                              id="meta-header-text"
                              className="ts-input"
                              maxLength={60}
                              value={form.header.text || ""}
                              disabled={locked}
                              onChange={(e) => setForm((f) => ({ ...f, header: { ...f.header, text: e.target.value } }))}
                            />
                          </div>
                        )}
                      </div>

                      {headerIssues.length > 0 && (
                        <div className="ts-note is-warn">
                          <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
                          <ul>{headerIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
                        </div>
                      )}

                      {["IMAGE", "VIDEO", "DOCUMENT"].includes(form.header.type || "") && !locked && (
                        <div className="ts-field">
                          <span className="ts-label">Örnek medya</span>
                          <input
                            type="file"
                            className="ts-input"
                            accept={form.header.type === "IMAGE" ? "image/*" : form.header.type === "VIDEO" ? "video/*" : ".pdf,application/pdf"}
                            disabled={saving}
                            onChange={(e) => { const f = e.target.files?.[0] || null; e.target.value = ""; void onHeaderMedia(f); }}
                          />
                          {form.header.example_handle && (
                            <span className="ts-badge is-approved">
                              <CheckCircle2 size={12} strokeWidth={2} aria-hidden="true" />
                              Yüklendi
                            </span>
                          )}
                        </div>
                      )}

                      <div className="ts-field">
                        <label className="ts-label" htmlFor="meta-footer">
                          Alt bilgi ({form.footer_text.length}/{FOOTER_MAX})
                        </label>
                        <input
                          id="meta-footer"
                          ref={footerRef}
                          className="ts-input"
                          maxLength={FOOTER_MAX}
                          value={form.footer_text}
                          disabled={locked}
                          placeholder="Örn. 3K Kampüs — {{sube}}"
                          onChange={(e) => setForm((f) => ({ ...f, footer_text: e.target.value }))}
                        />
                        {!locked && (
                          <>
                            <TemplateVariablePanel
                              onInsert={insertFooterVariable}
                              allowedKeys={FOOTER_VARIABLE_KEYS}
                            />
                            {footerVars.map((key) => (
                              <label key={key} className="ts-field" style={{ marginTop: 6 }}>
                                <span className="ts-label"><code>{`{{${key}}}`}</code> sabit metni</span>
                                <input
                                  className="ts-input"
                                  value={form.example_values[key] || ""}
                                  onChange={(e) => setForm((f) => ({
                                    ...f,
                                    example_values: { ...f.example_values, [key]: e.target.value },
                                  }))}
                                />
                              </label>
                            ))}
                          </>
                        )}
                      </div>
                    </div>
                  </section>

                  <section className="ts-card">
                    <div className="ts-card-head">
                      <span className="ts-card-head-left">
                        <MousePointerClick size={14} strokeWidth={2} aria-hidden="true" />
                        4. Etkileşimli Butonlar
                      </span>
                    </div>
                    <div className="ts-card-body">
                      {!locked && (
                        <div className="ts-btnbar">
                          <button type="button" className="ts-btn is-sm" disabled={buttonCounts.total >= 10 || buttonCounts.qr >= 10} onClick={() => addButton("QUICK_REPLY")}>+ Hızlı yanıt</button>
                          <button type="button" className="ts-btn is-sm" disabled={buttonCounts.total >= 10 || buttonCounts.url >= 2} onClick={() => addButton("URL")}>+ Bağlantı</button>
                          <button type="button" className="ts-btn is-sm" disabled={buttonCounts.total >= 10 || buttonCounts.phone >= 1} onClick={() => addButton("PHONE_NUMBER")}>+ Telefon</button>
                        </div>
                      )}
                      {form.buttons.length === 0 ? (
                        <p className="ts-hint">Buton yok (maks. 10: en fazla 2 bağlantı, 1 telefon)</p>
                      ) : (
                        <div>
                          {form.buttons.map((btn, idx) => (
                            <div key={idx} className="ts-btnrow">
                              <span className="ts-btnrow-type">
                                {btn.type === "QUICK_REPLY" ? "Hızlı yanıt" : btn.type === "URL" ? "Bağlantı" : "Telefon"}
                              </span>
                              <input
                                className="ts-input"
                                value={btn.text || ""}
                                disabled={locked}
                                maxLength={25}
                                placeholder="Buton metni"
                                onChange={(e) => updateButton(idx, { text: e.target.value })}
                              />
                              {btn.type === "URL" && (
                                <input
                                  className="ts-input"
                                  value={btn.url || ""}
                                  disabled={locked}
                                  placeholder="https://site.com/{{odeme_link}}"
                                  onChange={(e) => updateButton(idx, { url: e.target.value })}
                                />
                              )}
                              {(btn.type === "PHONE_NUMBER" || btn.type === "PHONE") && (
                                <input
                                  className="ts-input"
                                  value={btn.phone_number || btn.phone || ""}
                                  disabled={locked}
                                  placeholder="+90555…"
                                  onChange={(e) => updateButton(idx, { phone_number: e.target.value })}
                                />
                              )}
                              {!locked && (
                                <button type="button" className="ts-btn is-sm is-danger" onClick={() => removeButton(idx)}>
                                  Kaldır
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </section>

                  {editing && (
                    <section className="ts-card">
                      <div className="ts-card-head">
                        <span className="ts-card-head-left">
                          <Wrench size={14} strokeWidth={2} aria-hidden="true" />
                          İşlemler
                        </span>
                      </div>
                      <div className="ts-card-body">
                        <div className="ts-btnbar">
                          <button type="button" className="ts-btn is-sm" disabled={saving} onClick={handleClone}>
                            <Copy size={13} strokeWidth={2} aria-hidden="true" />
                            <span>Kopyala</span>
                          </button>
                          {editing.status !== "DRAFT" && (
                            <button
                              type="button"
                              className="ts-btn is-sm"
                              disabled={saving}
                              onClick={() => runAction("Durum güncellendi", () => refreshLocalMetaTemplateStatus(editing.id))}
                            >
                              <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />
                              <span>Durum sorgula</span>
                            </button>
                          )}
                          {!editing.app_template_id && (
                            <button
                              type="button"
                              className="ts-btn is-sm"
                              disabled={saving || !(editing.body_named || "").trim()}
                              onClick={handleCreateAppFromEditing}
                            >
                              <Link2 size={13} strokeWidth={2} aria-hidden="true" />
                              <span>Uygulamaya aktar</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="ts-btn is-sm is-danger"
                            disabled={saving || !!editing.is_system_active}
                            title={editing.is_system_active ? "Bildirimde kullanılıyor, silinemez" : "Şablonu sil"}
                            onClick={handleDelete}
                          >
                            <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                            <span>Sil</span>
                          </button>
                        </div>
                        {editing.is_system_active && editing.system_usages?.length ? (
                          <p className="ts-hint">Aktif: {dedupeUsageLabels(editing.system_usages).join(" · ")}</p>
                        ) : editing.app_template_id ? (
                          <p className="ts-hint">Bağlı uygulama şablonu: {editing.app_template_name || "—"}</p>
                        ) : null}
                      </div>
                    </section>
                  )}
                </div>

                <aside className="ts-studio-side">
                  <div className="ts-card">
                    <div className="ts-card-head">
                      <span>Canlı WhatsApp Önizleme</span>
                      <span className="ts-num">{(form.body_named || "").length} kr</span>
                    </div>
                    <div className="ts-preview-canvas">
                      <div className="ts-preview-bubble">
                        {form.header.type === "TEXT" && form.header.text && (
                          <p className="ts-b-head">{resolvePreviewVariables(form.header.text, livePreviewContext)}</p>
                        )}
                        {["IMAGE", "VIDEO", "DOCUMENT"].includes(form.header.type || "") && (
                          <div className="st-wa-media">
                            {HEADER_MEDIA_LABEL[form.header.type || ""] || "Medya"}
                          </div>
                        )}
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
                        {form.footer_text && (
                          <p className="ts-b-foot">{resolvePreviewVariables(form.footer_text, livePreviewContext)}</p>
                        )}
                        <div style={{ display: "flex", justifyContent: "flex-end", fontSize: 11, opacity: 0.7 }}>
                          {now} ✓✓
                        </div>
                        {form.buttons.length > 0 && (
                          <div style={{ borderTop: "1px solid var(--ts-wa-border)", marginTop: 6, paddingTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                            {form.buttons.map((b, i) => (
                              <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, color: "var(--ts-primary-ink)", fontSize: 12.5, fontWeight: 600 }}>
                                {b.type === "URL" ? <Link2 size={13} /> : b.type === "PHONE_NUMBER" || b.type === "PHONE" ? <Phone size={13} /> : <CornerUpLeft size={13} />}
                                <span>{b.text || "Buton"}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="ts-card">
                    <div className="ts-card-head">
                      <span>Meta Onay Kalite Kontrolü</span>
                      {(() => {
                        const nameOk = /^[a-z0-9_]+$/.test(form.name || "");
                        const mediaOk =
                          exampleVars.every((k) => (form.example_values[k] || "").trim())
                          && (!["IMAGE", "VIDEO", "DOCUMENT"].includes(form.header.type || "") || Boolean(form.header.example_handle) || locked);
                        const warnCount =
                          (nameOk ? 0 : 1) + contentIssues.length + (mediaOk ? 0 : 1);
                        return (
                          <span className="ts-num">
                            {warnCount === 0 ? "Hazır" : `${warnCount} eksik`}
                          </span>
                        );
                      })()}
                    </div>
                    <ul className="ts-checklist">
                      <li className={/^[a-z0-9_]+$/.test(form.name || "") ? "is-ok" : "is-warn"}>
                        {/^[a-z0-9_]+$/.test(form.name || "") ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                        <span>Şablon adı küçük harf ve alt çizgi formatında</span>
                      </li>
                      <li className={contentIssues.length === 0 ? "is-ok" : "is-warn"}>
                        {contentIssues.length === 0 ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                        <span>{contentIssues.length === 0 ? "Değişken yerleşimi Meta kurallarına uygun" : "İçerikte düzeltilmesi gereken Meta riski var"}</span>
                      </li>
                      <li className={(exampleVars.every((k) => (form.example_values[k] || "").trim()) && (!["IMAGE","VIDEO","DOCUMENT"].includes(form.header.type || "") || Boolean(form.header.example_handle) || locked)) ? "is-ok" : "is-warn"}>
                        {(exampleVars.every((k) => (form.example_values[k] || "").trim()) && (!["IMAGE","VIDEO","DOCUMENT"].includes(form.header.type || "") || Boolean(form.header.example_handle) || locked)) ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                        <span>Örnek değerler ve medya hazır</span>
                      </li>
                    </ul>
                  </div>

                  {usedVariables.length > 0 && (
                    <div className="ts-card">
                      <div className="ts-card-head">
                        <span>Kullanılan Değişkenler</span>
                        <span className="ts-num">{usedVariables.length}</span>
                      </div>
                      <div className="ts-varlist">
                        {usedVariables.map((v) => (
                          <span key={v} className="ts-varpill">{`{{${v}}}`}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            </div>

            <footer className="ts-studio-mfoot">
              <button type="button" className="ts-btn" onClick={closeSheet} disabled={saving}>Kapat</button>
              <button type="submit" className="ts-btn is-primary" disabled={saving}>
                {saving ? "Kaydediliyor…" : editing ? "Kaydet" : "Oluştur"}
              </button>
            </footer>
          </form>
        </div>
      )}
      <CommConfirmDialog
        state={confirmState}
        busy={saving}
        onClose={() => setConfirmState(null)}
      />

      <CommDialog
        open={Boolean(cloneTarget)}
        title="Şablonu Kopyala"
        description={cloneTarget ? `“${cloneTarget.name}” şablonundan yeni taslak oluşturulur.` : undefined}
        disableDismiss={saving}
        onClose={() => { if (!saving) setCloneTarget(null); }}
        width={440}
        footer={
          <>
            <button type="button" className="comm-btn-secondary" onClick={() => setCloneTarget(null)} disabled={saving}>
              Vazgeç
            </button>
            <button
              type="submit"
              form="meta-clone-form"
              className="comm-btn-primary"
              disabled={saving || !suggestMetaTemplateName(cloneName)}
            >
              {saving ? "Kopyalanıyor…" : "Kopya oluştur"}
            </button>
          </>
        }
      >
        <form id="meta-clone-form" onSubmit={submitClone} style={{ display: "grid", gap: 10 }}>
          <label className="ts-label" htmlFor="meta-clone-name">Yeni şablon adı</label>
          <input
            id="meta-clone-name"
            className="ts-input"
            value={cloneName}
            maxLength={512}
            placeholder="ornek_sablon_v2"
            onChange={(e) => {
              setCloneName(e.target.value);
              setCloneError(null);
            }}
            autoFocus
          />
          <p className="ts-hint" style={{ margin: 0 }}>
            Kaydedilecek ad: <code>{suggestMetaTemplateName(cloneName) || "—"}</code>
          </p>
          {cloneError && (
            <p style={{ margin: 0, color: "#b91c1c", fontSize: 12.5, fontWeight: 600 }}>{cloneError}</p>
          )}
        </form>
      </CommDialog>

      <UnsavedChangesModal {...unsavedGuard.leaveDialogProps} />
    </div>
  );
}
