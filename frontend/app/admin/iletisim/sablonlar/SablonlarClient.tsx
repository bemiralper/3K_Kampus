"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  FolderCog,
  CheckCircle2,
  ChevronRight,
  FilePenLine,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import { CommConfirmDialog, type CommConfirmState } from "@/components/communication";
import UnsavedChangesModal from "@/components/UnsavedChangesModal";
import { useUnsavedChangesGuard } from "@/lib/hooks/useUnsavedChangesGuard";
import { dedupeUsageLabels, formatTemplatePlainPreview } from "@/components/communication/TemplatePreviewText";
import TemplateInspectorPanel, {
  extractTemplateVariables,
} from "@/components/communication/TemplateInspectorPanel";
import TemplateEditorPanel, {
  composerToTemplateForm,
  templateFormToComposer,
  TemplateEditorForm,
} from "@/components/communication/TemplateEditorPanel";
import { catalogTemplateGroups } from "@/components/communication/notification-event-utils";
import { useSheetChrome } from "@/components/communication/useSheetChrome";
import { useLivePreviewContext } from "@/components/communication/useLivePreviewContext";
import "@/components/communication/communication.css";
import { useHubActionsSlot } from "@/components/communication/useHubActionsSlot";
import "@/components/communication/templates-studio.css";
import { ComposerState, createComposerState } from "@/components/communication/composer-utils";
import { trIncludes } from "@/lib/text-format";
import {
  categoryLabelMap,
  createTemplate,
  createTemplateCategory,
  deleteTemplate,
  deleteTemplateCategory,
  fetchNotificationEvents,
  fetchTemplateCategories,
  fetchTemplates,
  MessageTemplateItem,
  NotificationEventCatalog,
  saveNotificationBinding,
  TEMPLATE_AUDIENCE_LABELS,
  TemplateCategoryItem,
  updateTemplate,
} from "@/lib/communication-api";
import {
  notifyCommunicationTemplateUsageChanged,
  useRefreshOnCommunicationTemplateUsageChange,
} from "@/lib/communication-template-usage-sync";

const EMPTY_FORM: TemplateEditorForm = {
  name: "",
  body: "",
  header_type: "NONE",
  header_text: "",
  footer_text: "",
  category: "ozel",
  audience_scope: "admin",
  odev_pdf_role: "",
  meta_template_id: "",
  also_create_meta_template: false,
  meta_channel_config_id: "",
  meta_template_name: "",
  template_group: "",
  bind_event_key: "",
  bind_recipient: "",
  bind_on_save: false,
};

const PAGE_SIZE = 12;

const USAGE_OPTIONS: [string, string][] = [
  ["", "Tüm şablonlar"],
  ["system", "Sistemde aktif"],
  ["free", "Bağımsız (serbest)"],
];

function headerFieldsFromTemplate(t: MessageTemplateItem) {
  const h = t.header_json || {};
  const type = (h.type || "NONE").toUpperCase() === "TEXT" ? "TEXT" : "NONE";
  return {
    header_type: type as "NONE" | "TEXT",
    header_text: type === "TEXT" ? (h.text || "") : "",
    footer_text: t.footer_text || "",
  };
}

function headerPayloadFromForm(form: TemplateEditorForm) {
  const header_json =
    form.header_type === "TEXT"
      ? { type: "TEXT" as const, text: (form.header_text || "").trim() }
      : {};
  return {
    header_json,
    footer_text: (form.footer_text || "").trim(),
  };
}

export default function SablonlarClient({
  portal = "admin",
}: {
  portal?: "admin" | "muhasebe";
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const initialCategory = searchParams.get("category") || "";
  const defaultAudience = portal === "muhasebe" ? "muhasebe" : "admin";
  const audienceOptions = useMemo(() => {
    const entries = Object.entries(TEMPLATE_AUDIENCE_LABELS);
    if (portal !== "muhasebe") return entries;
    return entries.filter(([key]) => key === "muhasebe");
  }, [portal]);

  const [templates, setTemplates] = useState<MessageTemplateItem[]>([]);
  const [categories, setCategories] = useState<TemplateCategoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState(initialCategory);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const [editing, setEditing] = useState<MessageTemplateItem | null>(null);
  const [form, setForm] = useState<TemplateEditorForm>({
    ...EMPTY_FORM,
    audience_scope: defaultAudience,
  });
  const [composerState, setComposerState] = useState<ComposerState>(createComposerState(""));
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [newCategoryLabel, setNewCategoryLabel] = useState("");
  const [newCategoryAudience, setNewCategoryAudience] = useState(defaultAudience);
  const [categorySaving, setCategorySaving] = useState(false);
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [audienceFilter, setAudienceFilter] = useState("");
  const [usageFilter, setUsageFilter] = useState("");
  const [inspectedId, setInspectedId] = useState<string>("");
  const [page, setPage] = useState(1);
  const [eventCatalog, setEventCatalog] = useState<NotificationEventCatalog | null>(null);
  const livePreviewContext = useLivePreviewContext();
  const hubActionsSlot = useHubActionsSlot();

  const labels = useMemo(() => categoryLabelMap(categories), [categories]);
  const templateGroups = useMemo(() => catalogTemplateGroups(eventCatalog), [eventCatalog]);

  const [initialSnap, setInitialSnap] = useState<string>("");

  const currentSnap = useMemo(
    () => JSON.stringify({ form, body: composerState.text || "" }),
    [form, composerState.text],
  );
  const isStudioDirty = sheetOpen && Boolean(initialSnap) && currentSnap !== initialSnap;

  const unsavedGuard = useUnsavedChangesGuard({
    isDirty: isStudioDirty,
    enabled: sheetOpen && !saving,
    title: "Kaydedilmemiş değişiklikler",
    message: "Bu mesaj şablonunda kaydedilmemiş değişiklikler var. Çıkarsanız değişiklikler kaybolacak.",
  });

  const forceCloseSheet = useCallback(() => {
    setSheetOpen(false);
    setEditing(null);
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
  useSheetChrome(showCategoryForm, () => {
    if (!categorySaving) setShowCategoryForm(false);
  });

  const loadCategories = useCallback(async () => {
    const res = await fetchTemplateCategories(false, portal !== "muhasebe");
    setCategories(res.categories);
    return res.categories;
  }, [portal]);

  const reqSeqRef = useRef(0);
  const [confirmState, setConfirmState] = useState<CommConfirmState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [, res] = await Promise.all([
        loadCategories(),
        fetchTemplates(categoryFilter || undefined),
      ]);
      if (seq !== reqSeqRef.current) return;
      setTemplates(res.templates);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Şablonlar yüklenemedi");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [categoryFilter, loadCategories]);

  useEffect(() => {
    load();
  }, [load]);

  useRefreshOnCommunicationTemplateUsageChange(load);

  useEffect(() => {
    fetchNotificationEvents()
      .then(setEventCatalog)
      .catch(() => setEventCatalog(null));
  }, []);

  useEffect(() => {
    const fromUrl = searchParams.get("category") || "";
    if (fromUrl !== categoryFilter) {
      setCategoryFilter(fromUrl);
    }
    // URL → state sync only when query changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const selectCategory = (slug: string) => {
    setCategoryFilter(slug);
    const sp = new URLSearchParams(searchParams.toString());
    if (slug) sp.set("category", slug);
    else sp.delete("category");
    const qs = sp.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  };

  const resetForm = (category?: string) => {
    setForm({
      ...EMPTY_FORM,
      category: category || categoryFilter || "ozel",
      audience_scope: defaultAudience,
    });
    setComposerState(createComposerState(""));
  };

  const openCreate = () => {
    const nextForm: TemplateEditorForm = {
      ...EMPTY_FORM,
      category: categoryFilter || "ozel",
      audience_scope: defaultAudience,
    };
    const nextComposer = createComposerState("");
    setEditing(null);
    setForm(nextForm);
    setComposerState(nextComposer);
    setInitialSnap(JSON.stringify({ form: nextForm, body: nextComposer.text || "" }));
    unsavedGuard.resetBypass();
    setSuccessMsg(null);
    setPane("edit");
    setSheetOpen(true);
  };

  const openEdit = (t: MessageTemplateItem) => {
    const nextForm: TemplateEditorForm = {
      name: t.name,
      body: t.body,
      ...headerFieldsFromTemplate(t),
      category: t.category,
      audience_scope: t.audience_scope || "genel",
      odev_pdf_role: t.odev_pdf_role || "",
      meta_template_id: t.meta_template || "",
      template_group: t.template_group || "",
    };
    const nextComposer = templateFormToComposer(t.body);
    setEditing(t);
    setForm(nextForm);
    setComposerState(nextComposer);
    setInitialSnap(JSON.stringify({ form: nextForm, body: nextComposer.text || "" }));
    unsavedGuard.resetBypass();
    setSuccessMsg(null);
    setPane("edit");
    setSheetOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    const {
      meta_template_id,
      also_create_meta_template,
      meta_channel_config_id,
      meta_template_name,
      header_type: _ht,
      header_text: _hx,
      footer_text: _ft,
      bind_event_key,
      bind_recipient,
      bind_on_save,
      ...rest
    } = composerToTemplateForm(form, composerState);
    const headerFields = headerPayloadFromForm(form);
    const payload = {
      ...rest,
      ...headerFields,
      template_group: form.template_group || "",
      meta_template_id: meta_template_id || null,
      also_create_meta_template: !editing && !!also_create_meta_template,
      meta_channel_config_id:
        !editing && also_create_meta_template ? (meta_channel_config_id || null) : undefined,
      meta_template_name:
        !editing && also_create_meta_template ? (meta_template_name || undefined) : undefined,
    };
    try {
      if (editing) {
        await updateTemplate(editing.id, {
          ...rest,
          ...headerFields,
          meta_template_id: meta_template_id || null,
        });
        setSuccessMsg("Şablon güncellendi.");
      } else {
        const created = await createTemplate(payload);
        let bindNote = "";
        if (bind_on_save && bind_event_key && bind_recipient) {
          try {
            await saveNotificationBinding({
              event_key: bind_event_key,
              recipient_type: bind_recipient as "VELI" | "OGRENCI" | "PERSONEL",
              message_template_id: created.id,
              meta_template_id: created.pairing?.meta_template?.id || null,
              send_mode: "AUTO",
              is_active: true,
            });
            notifyCommunicationTemplateUsageChanged();
            bindNote = " Bildirim olayına bağlandı.";
          } catch (bindErr) {
            bindNote = ` Şablon oluştu ancak olaya bağlanamadı: ${
              bindErr instanceof Error ? bindErr.message : "hata"
            }`;
          }
        }
        const metaName = created.pairing?.meta_template?.name;
        setSuccessMsg(
          (created.info
            || (
              metaName
                ? `Şablon oluşturuldu ve Meta taslağı eklendi (${metaName}). ${created.pairing?.info || ""}`
                : "Şablon oluşturuldu."
            )) + bindNote,
        );
      }
      forceCloseSheet();
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kayıt başarısız");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (target?: MessageTemplateItem) => {
    const tpl = target || editing;
    if (!tpl) return;
    const usageHint = tpl.is_system_active && tpl.system_usages?.length
      ? ` Bu şablon ${dedupeUsageLabels(tpl.system_usages).join(", ")} bildiriminde kullanılıyor.`
      : "";
    setConfirmState({
      title: "Şablonu sil",
      description: `“${tpl.name}” şablonu kalıcı olarak silinecek.${usageHint}`,
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        setDeletingId(tpl.id);
        setError(null);
        setSuccessMsg(null);
        try {
          const res = await deleteTemplate(tpl.id);
          if (res.warning) {
            setSuccessMsg(res.warning);
          }
          if (editing?.id === tpl.id) {
            forceCloseSheet();
            resetForm();
          }
          notifyCommunicationTemplateUsageChanged();
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Silme başarısız");
        } finally {
          setDeletingId(null);
        }
      },
    });
  };

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (categorySaving) return;
    if (!newCategoryLabel.trim()) return;
    setCategorySaving(true);
    setError(null);
    try {
      const created = await createTemplateCategory(newCategoryLabel.trim(), newCategoryAudience);
      setNewCategoryLabel("");
      setNewCategoryAudience(defaultAudience);
      setShowCategoryForm(false);
      await loadCategories();
      selectCategory(created.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kategori eklenemedi");
    } finally {
      setCategorySaving(false);
    }
  };

  const handleDeleteCategory = (cat: TemplateCategoryItem) => {
    setConfirmState({
      title: "Kategoriyi kaldır",
      description: `“${cat.label}” kategorisi kaldırılacak.`,
      confirmLabel: "Kaldır",
      danger: true,
      onConfirm: async () => {
        setDeletingId(cat.id);
        setError(null);
        try {
          await deleteTemplateCategory(cat.id);
          if (categoryFilter === cat.slug) selectCategory("");
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Kategori silinemedi");
        } finally {
          setDeletingId(null);
        }
      },
    });
  };

  const totals = templates.reduce(
    (acc, t) => ({
      sent: acc.sent + t.stats_sent,
      read: acc.read + t.stats_read,
      failed: acc.failed + t.stats_failed,
    }),
    { sent: 0, read: 0, failed: 0 },
  );

  const activeCategories = categories.filter((c) => c.is_active);
  const totalTemplateCount = useMemo(
    () => activeCategories.reduce((sum, c) => sum + (c.template_count ?? 0), 0),
    [activeCategories],
  );

  const visibleTemplates = useMemo(() => {
    const q = search.trim();
    return templates.filter((t) => {
      if (q && !trIncludes(t.name, q) && !trIncludes(t.body, q)) {
        return false;
      }
      if (groupFilter && (t.template_group || "") !== groupFilter) return false;
      if (audienceFilter && (t.audience_scope || "genel") !== audienceFilter) return false;
      if (usageFilter === "system" && !t.is_system_active) return false;
      if (usageFilter === "free" && t.is_system_active) return false;
      return true;
    });
  }, [templates, search, groupFilter, audienceFilter, usageFilter]);

  const activeFilters = [
    groupFilter && {
      key: "group",
      label: templateGroups.find((g) => g.key === groupFilter)?.label || groupFilter,
      clear: () => setGroupFilter(""),
    },
    audienceFilter && {
      key: "audience",
      label: TEMPLATE_AUDIENCE_LABELS[audienceFilter] || audienceFilter,
      clear: () => setAudienceFilter(""),
    },
    usageFilter && {
      key: "usage",
      label: USAGE_OPTIONS.find(([k]) => k === usageFilter)?.[1] || usageFilter,
      clear: () => setUsageFilter(""),
    },
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];

  const clearFilters = () => {
    setGroupFilter("");
    setAudienceFilter("");
    setUsageFilter("");
    setSearch("");
  };

  useEffect(() => {
    setPage(1);
  }, [categoryFilter, search, groupFilter, audienceFilter, usageFilter]);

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

  const activeCount = useMemo(
    () => templates.filter((t) => t.is_system_active).length,
    [templates],
  );
  const metaLinkedCount = useMemo(
    () => templates.filter((t) => Boolean(t.meta_template_name)).length,
    [templates],
  );
  const activePct = templates.length > 0 ? Math.round((activeCount / templates.length) * 100) : 0;

  const categorySelectOptions = useMemo(
    () => [
      { value: "", label: `Tüm kategoriler (${totalTemplateCount})` },
      ...activeCategories.map((c) => ({
        value: c.slug,
        label: `${c.label} (${c.template_count ?? 0})`,
      })),
    ],
    [activeCategories, totalTemplateCount],
  );

  const topBarActions = (
    <>
      <button
        type="button"
        className="ts-btn"
        onClick={() => setShowCategoryForm(true)}
        title="Kategorileri yönet"
      >
        <FolderCog size={15} strokeWidth={2} aria-hidden="true" />
        <span>Kategoriler</span>
      </button>
      <button type="button" className="ts-btn is-primary" onClick={openCreate}>
        <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
        <span>Yeni şablon</span>
      </button>
    </>
  );

  const inner = (
    <div className="ts-body">
      {hubActionsSlot ? createPortal(topBarActions, hubActionsSlot) : (
        <div className="ts-topbar-actions" style={{ paddingBottom: 0 }}>
          {topBarActions}
        </div>
      )}

      {(error || successMsg) && (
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
          {successMsg && (
            <div className="ts-alert is-success" role="status">
              <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
              <span>{successMsg}</span>
              <button type="button" className="ts-alert-x" onClick={() => setSuccessMsg(null)} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>
          )}
        </>
      )}

      {/* Single compact inline KPI & filter strip */}
      <div className="ts-kpi-strip">
        <div className="ts-kpi-items" role="group" aria-label="Mesaj şablonları özeti ve filtresi">
          <button
            type="button"
            className={`ts-kpi-item${usageFilter === "" ? " is-active" : ""}`}
            aria-pressed={usageFilter === ""}
            onClick={() => setUsageFilter("")}
          >
            <strong>{templates.length.toLocaleString("tr-TR")}</strong>
            <span>Toplam</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ts-kpi-item is-ok${usageFilter === "system" ? " is-active" : ""}`}
            aria-pressed={usageFilter === "system"}
            onClick={() => setUsageFilter("system")}
          >
            <strong>{activeCount.toLocaleString("tr-TR")}</strong>
            <span>Aktif</span>
            <span className="ts-kpi-pct">%{activePct}</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ts-kpi-item${usageFilter === "free" ? " is-active" : ""}`}
            aria-pressed={usageFilter === "free"}
            onClick={() => setUsageFilter("free")}
          >
            <strong>{Math.max(0, templates.length - activeCount).toLocaleString("tr-TR")}</strong>
            <span>Serbest</span>
          </button>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <span className="ts-kpi-item" style={{ cursor: "default" }}>
            <strong>{metaLinkedCount.toLocaleString("tr-TR")}</strong>
            <span>Meta eşli</span>
          </span>
          <span className="ts-kpi-sep" aria-hidden="true" />
          <span className="ts-kpi-item" style={{ cursor: "default" }}>
            <strong>{totals.sent.toLocaleString("tr-TR")}</strong>
            <span>Gönderim</span>
          </span>
          {totals.failed > 0 && (
            <>
              <span className="ts-kpi-sep" aria-hidden="true" />
              <span className="ts-kpi-item is-danger" style={{ cursor: "default" }}>
                <strong>{totals.failed.toLocaleString("tr-TR")}</strong>
                <span>Başarısız</span>
              </span>
            </>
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
            placeholder="Şablon adı veya metin ara…"
            aria-label="Şablon ara"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="ts-filter-select" style={{ flex: "0 1 200px" }}>
          <AuraSelect
            value={categoryFilter}
            options={categorySelectOptions}
            ariaLabel="Kategori filtresi"
            size="sm"
            onChange={selectCategory}
          />
        </div>
        <div className="ts-filter-select">
          <AuraSelect
            value={groupFilter}
            options={[
              { value: "", label: "Tüm gruplar" },
              ...templateGroups.map((group) => ({ value: group.key, label: group.label })),
            ]}
            ariaLabel="Grup filtresi"
            size="sm"
            onChange={setGroupFilter}
          />
        </div>
        <div className="ts-filter-select">
          <AuraSelect
            value={audienceFilter}
            options={[
              { value: "", label: "Tüm kitleler" },
              ...audienceOptions.map(([k, v]) => ({ value: k, label: v })),
            ]}
            ariaLabel="Hedef kitle filtresi"
            size="sm"
            onChange={setAudienceFilter}
          />
        </div>
        {(activeFilters.length > 0 || categoryFilter || search) && (
          <button
            type="button"
            className="ts-clear-link"
            onClick={() => {
              clearFilters();
              if (categoryFilter) selectCategory("");
            }}
          >
            Temizle
          </button>
        )}
      </div>

      {loading ? (
        <div className="ts-skeleton-rows" aria-busy="true" aria-label="Yükleniyor">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="ts-skel-row" />
          ))}
        </div>
      ) : visibleTemplates.length === 0 ? (
        <div className="ts-empty">
          <span className="ts-empty-icon" aria-hidden="true">
            {search || activeFilters.length || categoryFilter ? <Search size={22} /> : <Sparkles size={22} />}
          </span>
          <h3>{search || activeFilters.length || categoryFilter ? "Sonuç bulunamadı" : "Henüz şablon yok"}</h3>
          <p>
            {search || activeFilters.length || categoryFilter
              ? "Arama veya filtrelerle eşleşen şablon yok."
              : "Sık kullandığınız mesajları şablona dönüştürün; tek tıkla gönderin."}
          </p>
          <div className="ts-empty-actions">
            {(search || activeFilters.length > 0 || categoryFilter) && (
              <button
                type="button"
                className="ts-btn"
                onClick={() => {
                  clearFilters();
                  if (categoryFilter) selectCategory("");
                }}
              >
                Filtreleri temizle
              </button>
            )}
            <button type="button" className="ts-btn is-primary" onClick={openCreate}>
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
                    <th scope="col">Şablon</th>
                    <th scope="col">Durum</th>
                    <th scope="col">Değ.</th>
                    <th scope="col">Gönderim</th>
                    <th scope="col" className="is-right">İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedTemplates.map((t) => {
                    const isSelected = inspectedTemplate?.id === t.id;
                    const varCount = extractTemplateVariables(
                      `${t.header_json?.text || ""}\n${t.body}\n${t.footer_text || ""}`,
                    ).length;
                    const uniqueUsages = dedupeUsageLabels(t.system_usages);
                    return (
                      <tr
                        key={t.id}
                        tabIndex={0}
                        aria-selected={isSelected}
                        className={isSelected ? "is-selected" : ""}
                        onClick={() => setInspectedId(t.id)}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setInspectedId(t.id); } }}
                      >
                        <td>
                          <div className="ts-title-cell">
                            <span className="ts-row-title">{t.name}</span>
                            <span className="ts-row-sub">
                              {t.category_label || labels[t.category] || t.category} ·{" "}
                              {TEMPLATE_AUDIENCE_LABELS[t.audience_scope || "genel"]}
                              {uniqueUsages.length > 0 ? ` · ${uniqueUsages[0]}` : ""}
                            </span>
                          </div>
                        </td>
                        <td>
                          {t.is_system_active ? (
                            <span className="ts-badge is-approved">
                              <span className="ts-badge-dot" aria-hidden="true" />
                              Aktif
                            </span>
                          ) : (
                            <span className="ts-badge is-draft">
                              <span className="ts-badge-dot" aria-hidden="true" />
                              Hazır
                            </span>
                          )}
                        </td>
                        <td>
                          <span className="ts-var-chip" title={`${varCount} değişken`}>
                            {varCount}
                          </span>
                        </td>
                        <td>
                          <span className="ts-num" title={`${t.stats_sent} gönderildi / ${t.stats_read} okundu`}>
                            {t.stats_sent.toLocaleString("tr-TR")} / {t.stats_read.toLocaleString("tr-TR")}
                          </span>
                        </td>
                        <td className="is-right" onClick={(e) => e.stopPropagation()}>
                          <div className="ts-row-acts">
                            <button
                              type="button"
                              className="ts-icon-act"
                              title="Stüdyoda düzenle"
                              aria-label={`${t.name} düzenle`}
                              onClick={() => openEdit(t)}
                            >
                              <FilePenLine size={15} strokeWidth={2} />
                            </button>
                            <button
                              type="button"
                              className="ts-icon-act is-danger"
                              disabled={deletingId === t.id}
                              title="Sil"
                              aria-label={`${t.name} sil`}
                              onClick={() => handleDelete(t)}
                            >
                              <Trash2 size={15} strokeWidth={2} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="ts-mobile-cards">
              {pagedTemplates.map((t) => {
                const varCount = extractTemplateVariables(
                  `${t.header_json?.text || ""}\n${t.body}\n${t.footer_text || ""}`,
                ).length;
                return (
                  <article key={t.id} className="ts-mcard">
                    <div className="ts-mcard-head">
                      <div className="ts-mcard-title-wrap">
                        <span className="ts-mcard-title">{t.name}</span>
                        <span className="ts-mcard-slug">
                          {t.category_label || labels[t.category] || t.category} · {varCount} değ.
                        </span>
                      </div>
                      <span className={`ts-badge ${t.is_system_active ? "is-approved" : "is-draft"}`}>
                        <span className="ts-badge-dot" aria-hidden="true" />
                        {t.is_system_active ? "Aktif" : "Hazır"}
                      </span>
                    </div>
                    <div className="ts-mcard-body">
                      <p className="ts-mcard-body-text">
                        {formatTemplatePlainPreview(t.body) || "İçerik önizlemesi yok"}
                      </p>
                    </div>
                    <div className="ts-mcard-foot">
                      <span className="ts-num">
                        {t.stats_sent.toLocaleString("tr-TR")} gönd. · {t.stats_read.toLocaleString("tr-TR")} ok.
                      </span>
                      <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                        <button
                          type="button"
                          className="ts-icon-act is-danger"
                          disabled={deletingId === t.id}
                          aria-label={`${t.name} sil`}
                          onClick={() => handleDelete(t)}
                        >
                          <Trash2 size={14} strokeWidth={2} />
                        </button>
                        <button type="button" className="ts-mcard-cta" onClick={() => openEdit(t)}>
                          <span>Düzenle</span>
                          <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                      </div>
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
              subtitle={`${inspectedTemplate.category_label || labels[inspectedTemplate.category] || inspectedTemplate.category} · ${TEMPLATE_AUDIENCE_LABELS[inspectedTemplate.audience_scope || "genel"]}`}
              statusLabel={inspectedTemplate.is_system_active ? "Aktif" : "Hazır"}
              statusTone={inspectedTemplate.is_system_active ? "is-approved" : "is-draft"}
              headerType={inspectedTemplate.header_json?.type}
              headerText={inspectedTemplate.header_json?.text}
              bodyText={inspectedTemplate.body || ""}
              footerText={inspectedTemplate.footer_text || ""}
              previewContext={livePreviewContext}
              usageLabel={
                inspectedTemplate.is_system_active && inspectedTemplate.system_usages?.length
                  ? dedupeUsageLabels(inspectedTemplate.system_usages).join(" · ")
                  : ""
              }
              usageHref={
                portal !== "muhasebe" && inspectedTemplate.system_usages?.find((u) => u.event_key)?.event_key
                  ? `/admin/iletisim/sablonlar?tab=auto&event=${encodeURIComponent(
                      inspectedTemplate.system_usages.find((u) => u.event_key)!.event_key!,
                    )}`
                  : undefined
              }
              stats={[
                { label: "Gönderildi", value: inspectedTemplate.stats_sent.toLocaleString("tr-TR") },
                { label: "Okundu", value: inspectedTemplate.stats_read.toLocaleString("tr-TR") },
                { label: "Başarısız", value: inspectedTemplate.stats_failed.toLocaleString("tr-TR") },
              ]}
              actions={
                <>
                  <button
                    type="button"
                    className="ts-btn is-primary"
                    onClick={() => openEdit(inspectedTemplate)}
                  >
                    <FilePenLine size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Düzenle</span>
                  </button>
                  <button
                    type="button"
                    className="ts-btn is-danger"
                    disabled={deletingId === inspectedTemplate.id}
                    onClick={() => handleDelete(inspectedTemplate)}
                  >
                    <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Sil</span>
                  </button>
                </>
              }
            />
          )}
        </div>
      )}

      {/* Focused Category Manager Modal */}
      {showCategoryForm && (
        <div
          className="ts-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Kategorileri yönet"
          onClick={() => setShowCategoryForm(false)}
        >
          <div className="ts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ts-modal-head">
              <h3>Kategoriler ({activeCategories.length})</h3>
              <button
                type="button"
                className="ts-icon-act"
                aria-label="Kapat"
                onClick={() => setShowCategoryForm(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="ts-modal-body">
              <form
                onSubmit={handleAddCategory}
                style={{ display: "flex", flexDirection: "column", gap: 10 }}
              >
                <div className="ts-row-2">
                  <input
                    type="text"
                    className="ts-input"
                    placeholder="Yeni kategori adı"
                    maxLength={64}
                    value={newCategoryLabel}
                    onChange={(e) => setNewCategoryLabel(e.target.value)}
                    aria-label="Yeni kategori adı"
                    autoFocus
                  />
                  <AuraSelect
                    value={newCategoryAudience}
                    options={audienceOptions.map(([k, v]) => ({ value: k, label: v }))}
                    ariaLabel="Hedef birim"
                    size="sm"
                    onChange={setNewCategoryAudience}
                  />
                </div>
                <button type="submit" className="ts-btn is-primary" disabled={categorySaving}>
                  <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
                  <span>{categorySaving ? "Ekleniyor…" : "Kategori ekle"}</span>
                </button>
              </form>

              <div className="ts-cat-list">
                {activeCategories.map((cat) => (
                  <div key={cat.id} className="ts-cat-item">
                    <div>
                      <strong>{cat.label}</strong>
                      <span className="ts-cat-item-meta">
                        {cat.template_count ?? 0} şablon · {TEMPLATE_AUDIENCE_LABELS[cat.audience_scope] || cat.audience_scope}
                      </span>
                    </div>
                    {(cat.template_count ?? 0) === 0 && (
                      <button
                        type="button"
                        className="ts-icon-act is-danger"
                        disabled={deletingId === cat.id}
                        aria-label={`${cat.label} kategorisini sil`}
                        onClick={() => handleDeleteCategory(cat)}
                      >
                        <Trash2 size={14} strokeWidth={2} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <CommConfirmDialog
        state={confirmState}
        busy={Boolean(deletingId)}
        onClose={() => setConfirmState(null)}
      />

      <UnsavedChangesModal {...unsavedGuard.leaveDialogProps} />

      {/* Full-Screen 2-Column Studio for Mesaj Şablonları */}
      {sheetOpen && (
        <div
          className="ts-studio"
          data-pane={pane}
          role="dialog"
          aria-modal="true"
          aria-labelledby="sablon-drawer-title"
        >
          <TemplateEditorPanel
            editing={editing}
            form={form}
            categories={categories}
            saving={saving}
            audienceOptions={audienceOptions}
            onChange={setForm}
            composerState={composerState}
            onComposerChange={setComposerState}
            onSubmit={handleSubmit}
            onCancel={closeSheet}
            onDelete={editing ? () => handleDelete(editing) : undefined}
            eventCatalog={eventCatalog}
            pane={pane}
            onPaneChange={setPane}
          />
        </div>
      )}
    </div>
  );

  return hubActionsSlot ? inner : <div className="ts-shell">{inner}</div>;
}