"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  emptyAudienceQuery,
  hasIncluded,
} from "@/app/admin/iletisim/toplu-gonder/audience-utils";
import {
  AudienceCatalog,
  AudienceFilter,
  AudiencePersonType,
  AudienceQueryPreview,
  CampaignAttachmentItem,
  WhatsAppAccount,
  WhatsAppMetaTemplateItem,
  fetchAccessibleWhatsAppAccounts,
  fetchAudienceCatalog,
  previewAudienceQuery,
} from "@/lib/communication-api";

export type BulkSendMode = "admin" | "coach" | "muhasebe";
export type DraftScheduleMode = "now" | "later";

interface PersistedDraft {
  query: AudienceFilter;
  title: string;
  templateName: string;
  templateLanguage: string;
  variableValues: Record<string, string>;
  accountId: string;
  attachments?: CampaignAttachmentItem[];
  scheduleMode?: DraftScheduleMode;
  scheduledAt?: string;
  savedAt: string;
}

const PREVIEW_DEBOUNCE_MS = 260;
const DRAFT_DEBOUNCE_MS = 500;

function draftKey(mode: BulkSendMode) {
  if (typeof window === "undefined") return `bs-draft:${mode}`;
  const kurum =
    window.localStorage.getItem("active_kurum_id") ||
    window.sessionStorage.getItem("active_kurum_id") ||
    "0";
  const sube =
    window.localStorage.getItem("active_sube_id") ||
    window.sessionStorage.getItem("active_sube_id") ||
    "0";
  return `bs-draft:${kurum}:${sube}:${mode}`;
}

function readDraft(mode: BulkSendMode): PersistedDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(draftKey(mode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedDraft;
    if (!parsed?.query) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Toplu gönderim stüdyosunun tüm durumunu tek yerde tutar:
 * kitle sorgusu + canlı önizleme (debounce), şablon/değişken/hesap, taslak kalıcılığı.
 * Bileşenler yalnız görünümle uğraşır.
 */
export function useBulkSendDraft(mode: BulkSendMode) {
  const isCoach = mode === "coach";
  const restored = useRef<PersistedDraft | null>(null);
  if (restored.current === null && typeof window !== "undefined") {
    restored.current = readDraft(mode) ?? ({} as PersistedDraft);
  }
  const initial = restored.current && restored.current.query ? restored.current : null;

  const [query, setQuery] = useState<AudienceFilter>(
    () => initial?.query ?? emptyAudienceQuery(isCoach ? ["ogrenci"] : []),
  );
  const [title, setTitle] = useState(initial?.title ?? "");
  const [templateName, setTemplateName] = useState(initial?.templateName ?? "");
  const [templateLanguage, setTemplateLanguage] = useState(initial?.templateLanguage ?? "tr");
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppMetaTemplateItem | null>(null);
  const [variableValues, setVariableValues] = useState<Record<string, string>>(initial?.variableValues ?? {});
  const [accountId, setAccountId] = useState(initial?.accountId ?? "");
  const [attachments, setAttachments] = useState<CampaignAttachmentItem[]>(initial?.attachments ?? []);
  const [scheduleMode, setScheduleMode] = useState<DraftScheduleMode>(initial?.scheduleMode ?? "now");
  const [scheduledAt, setScheduledAt] = useState(initial?.scheduledAt ?? "");
  const [restoredFromDraft, setRestoredFromDraft] = useState(!!initial);
  const [pickedLabels, setPickedLabels] = useState<Record<string, string>>({});
  const templateNameRef = useRef(templateName);
  useEffect(() => { templateNameRef.current = templateName; }, [templateName]);

  const [catalog, setCatalog] = useState<AudienceCatalog | null>(null);
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [preview, setPreview] = useState<AudienceQueryPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const personTypes = useMemo(
    () => (query.person_types || []) as AudiencePersonType[],
    [query.person_types],
  );
  const personTypesKey = personTypes.join("|");

  // Katalog: kişi türü değişince
  useEffect(() => {
    let cancelled = false;
    fetchAudienceCatalog(personTypes.length ? personTypes : undefined)
      .then((c) => { if (!cancelled) setCatalog(c); })
      .catch(() => { if (!cancelled) setCatalog(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personTypesKey]);

  // Hesaplar: bir kez — portala göre doğru departman hattını varsayılan seç ve eski hesabı doğrula
  useEffect(() => {
    let cancelled = false;
    fetchAccessibleWhatsAppAccounts()
      .then((res) => {
        if (cancelled) return;
        const list = res.accounts || [];
        setAccounts(list);
        const preferredDept = mode === "muhasebe" ? "ACCOUNTING" : mode === "coach" ? "COACHING" : null;
        const deptMatch = preferredDept
          ? list.find((a) => String(a.department || "").toUpperCase() === preferredDept)
          : undefined;
        setAccountId((prev) => {
          if (prev && list.some((a) => a.id === prev)) return prev;
          if (deptMatch) return deptMatch.id;
          return res.default_account_id || list[0]?.id || "";
        });
      })
      .catch(() => { if (!cancelled) setAccounts([]); });
    return () => { cancelled = true; };
  }, [mode]);

  // Canlı önizleme (debounce, yarış koruması)
  const previewSeq = useRef(0);
  useEffect(() => {
    if (!personTypes.length && !hasIncluded(query)) {
      previewSeq.current += 1;
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    const seq = ++previewSeq.current;
    const id = window.setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await previewAudienceQuery(query);
        if (seq === previewSeq.current) {
          setPreview(res);
          setPreviewError(null);
        }
      } catch (err) {
        if (seq === previewSeq.current) {
          setPreview(null);
          setPreviewError(err instanceof Error ? err.message : "Kitle hesaplanamadı");
        }
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [query, personTypes.length]);

  // Taslak kalıcılığı — debounce + pagehide/unmount flush
  const latestPayloadRef = useRef<PersistedDraft | null>(null);
  latestPayloadRef.current = {
    query,
    title,
    templateName,
    templateLanguage,
    variableValues,
    accountId,
    attachments,
    scheduleMode,
    scheduledAt,
    savedAt: new Date().toISOString(),
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const writeNow = () => {
      if (!latestPayloadRef.current) return;
      try {
        window.sessionStorage.setItem(draftKey(mode), JSON.stringify(latestPayloadRef.current));
      } catch {
        /* depolama dolu / kapalı — sessizce geç */
      }
    };
    const id = window.setTimeout(writeNow, DRAFT_DEBOUNCE_MS);
    window.addEventListener("pagehide", writeNow);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("pagehide", writeNow);
      writeNow();
    };
  }, [mode, query, title, templateName, templateLanguage, variableValues, accountId, attachments, scheduleMode, scheduledAt]);

  const reset = useCallback(() => {
    setQuery(emptyAudienceQuery(isCoach ? ["ogrenci"] : []));
    setTitle("");
    setTemplateName("");
    setTemplateLanguage("tr");
    setSelectedTemplate(null);
    setVariableValues({});
    setAttachments([]);
    setScheduleMode("now");
    setScheduledAt("");
    setPickedLabels({});
    setRestoredFromDraft(false);
    latestPayloadRef.current = null;
    if (typeof window !== "undefined") window.sessionStorage.removeItem(draftKey(mode));
  }, [isCoach, mode]);

  const onTemplateChange = useCallback(
    (name: string, language: string, tpl: WhatsAppMetaTemplateItem | null) => {
      const changed = templateNameRef.current !== name;
      templateNameRef.current = name;
      setTemplateName(name);
      if (changed) setVariableValues({});
      setTemplateLanguage(language || "tr");
      setSelectedTemplate(tpl);
    },
    [],
  );

  return {
    isCoach,
    mode,
    query, setQuery, personTypes,
    pickedLabels, setPickedLabels,
    title, setTitle,
    templateName, templateLanguage, selectedTemplate, onTemplateChange,
    variableValues, setVariableValues,
    attachments, setAttachments,
    scheduleMode, setScheduleMode,
    scheduledAt, setScheduledAt,
    accountId, setAccountId, accounts,
    catalog,
    preview, previewLoading, previewError,
    restoredFromDraft, dismissRestored: () => setRestoredFromDraft(false),
    reset,
  };
}

export type BulkSendDraft = ReturnType<typeof useBulkSendDraft>;
