// @ts-nocheck
// ========== Kaynak Kütüphanesi — Data Hook ==========
"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useKurum } from "@/lib/contexts/KurumContext";
import { notifyResourcesChanged } from "@/lib/resources-events";
import {
  fetchBooks,
  fetchBook,
  fetchDersler,
  fetchSinifSeviyeleri,
  fetchBookTypes,
  fetchPublishers,
  fetchBookStructure,
  createBookType,
  updateBookType,
  deleteBookType,
  createBook,
  updateBook,
  deleteBook,
  duplicateBook,
  duplicateUnit,
  duplicateTopic,
  duplicateContent,
  bulkTransferContents,
  bulkDeleteContents,
  bulkPrefixContentNames,
  groupContentsIntoTopic,
  moveTopic,
  uploadBookKapak,
  deleteBookKapak,
  fetchNextTestBatch,
  createUnit,
  updateUnit,
  deleteUnit,
  createTopic,
  updateTopic,
  deleteTopic,
  createContent,
  updateContent,
  patchContent,
  deleteContent,
  reorderUnits,
  reorderTopics,
  reorderContents,
} from "@/lib/resources-api";
import { toTitleCaseTr } from "@/lib/text-format";
import type {
  ResourceBook, ResourceUnit, ResourceTopic, ResourceContent,
  Ders, SinifSeviyesi, BookType,
  BookFormData, UnitFormData, TopicFormData, ContentFormData,
  BookTypeFormData, BulkTestFormState, BulkTestItemRow, BulkUnitRow, BulkTopicRow, Toast,
} from "../types";

// ───── initial form values ─────
const CURRENT_YEAR = new Date().getFullYear();

function formatApiError(err: unknown, fallback = "İşlem başarısız"): string {
  if (!err) return fallback;
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    const parts: string[] = [];
    for (const [key, val] of Object.entries(err as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        parts.push(`${key}: ${val.map(String).join(", ")}`);
      } else if (val != null) {
        parts.push(`${key}: ${String(val)}`);
      }
    }
    return parts.join(" · ") || fallback;
  }
  return fallback;
}

type ConfirmDialogState = {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
};

const INITIAL_BOOK_FORM: BookFormData = {
  ad: "", kod: "", book_type: "", ders: "", sinif_seviyeleri: [],
  publisher: null, yayinevi: "", yazar: "", yayin_yili: String(CURRENT_YEAR), toplam_sayfa: "",
  zorluk_min: "", zorluk_max: "", isbn: "", kapak_url: "",
  aciklama: "", aktif_mi: true, icerik_tamamlandi_mi: false, sira: 0,
};

const INITIAL_UNIT_FORM: UnitFormData = {
  id: null, book: null, ad: "", kod: "", sira: 0, aciklama: "", aktif_mi: true,
};

const INITIAL_TOPIC_FORM: TopicFormData = {
  id: null, unit: null, ad: "", kod: "", sira: 0, aciklama: "", aktif_mi: true,
};

const INITIAL_CONTENT_FORM: ContentFormData = {
  id: null, topic: null, ad: "", content_type: "CUSTOM", sira: 0,
  question_count: "", difficulty: "MIXED", page_start: "", page_end: "",
  estimated_minutes: "", video_url: "", video_duration: "", aciklama: "", aktif_mi: true,
};

const INITIAL_BOOKTYPE_FORM: BookTypeFormData = {
  id: null, kod: "", ad: "", renk: "secondary", ikon: "", sira: 0,
};

const INITIAL_BULK_TEST_FORM: BulkTestFormState = {
  namingMode: "numbered",
  templatePrefix: "",
  startMode: "auto",
  startNumber: "1",
  count: "1",
  defaultQuestionCount: "15",
  defaultDifficulty: "MIXED",
};

function syncBulkTestRows(
  names: string[],
  prev: BulkTestItemRow[],
  defaultQuestionCount: string,
  defaultDifficulty: string,
): BulkTestItemRow[] {
  const byName = new Map(prev.map((r) => [r.name, r]));
  return names.map((name, i) => {
    const existing = byName.get(name) || prev[i];
    if (existing) {
      return { ...existing, name };
    }
    return {
      name,
      question_count: defaultQuestionCount,
      difficulty: defaultDifficulty,
    };
  });
}

type UseResourcesOptions = {
  /** Verilirse bu kitabı yükler (yapı sayfası) */
  bookId?: number | null;
  /** Liste fetch'ini atla (yalnızca yapı sayfası) */
  skipBookList?: boolean;
};

export function useResources(opts: UseResourcesOptions = {}) {
  const { bookId = null, skipBookList = false } = opts;
  const { activeSube, initialized } = useKurum();
  // ───── Core data ─────
  const [books, setBooks] = useState<ResourceBook[]>([]);
  const [dersler, setDersler] = useState<Ders[]>([]);
  const [sinifSeviyeleri, setSinifSeviyeleri] = useState<SinifSeviyesi[]>([]);
  const [bookTypes, setBookTypes] = useState<BookType[]>([]);
  const [loading, setLoading] = useState(!skipBookList);
  const [error, setError] = useState<string | null>(null);
  const [bookDetailError, setBookDetailError] = useState<string | null>(null);
  const [loadingBookDetail, setLoadingBookDetail] = useState(Boolean(bookId));
  const structureRequestRef = useRef(0);

  // ───── Filters ─────
  const [searchTerm, setSearchTerm] = useState("");
  const [filterDers, setFilterDers] = useState("");
  const [filterSinif, setFilterSinif] = useState("");
  const [filterBookType, setFilterBookType] = useState("");
  const [filterYayinYili, setFilterYayinYili] = useState("");
  const [filterPublisher, setFilterPublisher] = useState("");
  const [filterIcerikTamamlandi, setFilterIcerikTamamlandi] = useState("");
  const [publishers, setPublishers] = useState<{ id: number; ad: string }[]>([]);

  // ───── Selected book ─────
  const [selectedBook, setSelectedBook] = useState<ResourceBook | null>(null);
  const [bookStructure, setBookStructure] = useState<ResourceBook | null>(null);
  const [loadingStructure, setLoadingStructure] = useState(false);

  // ───── Expand state ─────
  const [expandedUnits, setExpandedUnits] = useState<number[]>([]);
  const [expandedTopics, setExpandedTopics] = useState<number[]>([]);

  // ───── Drawer ─────
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"book" | "unit" | "topic" | "content">("book");
  const [drawerAction, setDrawerAction] = useState<"create" | "edit">("create");
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);

  // ───── Forms ─────
  const [bookForm, setBookForm] = useState<BookFormData>({ ...INITIAL_BOOK_FORM });
  const [unitForm, setUnitForm] = useState<UnitFormData>({ ...INITIAL_UNIT_FORM });
  const [topicForm, setTopicForm] = useState<TopicFormData>({ ...INITIAL_TOPIC_FORM });
  const [contentForm, setContentForm] = useState<ContentFormData>({ ...INITIAL_CONTENT_FORM });

  // ───── Book type modal ─────
  const [bookTypeModalOpen, setBookTypeModalOpen] = useState(false);
  const [bookTypeForm, setBookTypeForm] = useState<BookTypeFormData>({ ...INITIAL_BOOKTYPE_FORM });
  const [bookTypeLoading, setBookTypeLoading] = useState(false);

  // ───── Bulk modals ─────
  const [bulkTestOpen, setBulkTestOpen] = useState(false);
  const [bulkTestTopicId, setBulkTestTopicId] = useState<number | null>(null);
  const [bulkTestTopicName, setBulkTestTopicName] = useState("");
  const [bulkTestForm, setBulkTestForm] = useState<BulkTestFormState>({ ...INITIAL_BULK_TEST_FORM });
  const [bulkTestRows, setBulkTestRows] = useState<BulkTestItemRow[]>([]);
  const [bulkTestPreview, setBulkTestPreview] = useState<string[]>([]);
  const [bulkTestPreviewLoading, setBulkTestPreviewLoading] = useState(false);
  const [bulkTestLoading, setBulkTestLoading] = useState(false);
  const [bulkTestError, setBulkTestError] = useState<string | null>(null);

  const [bulkUnitOpen, setBulkUnitOpen] = useState(false);
  const [bulkUnitRows, setBulkUnitRows] = useState<BulkUnitRow[]>([{ id: "1", ad: "", kod: "" }]);
  const [bulkUnitLoading, setBulkUnitLoading] = useState(false);
  const [bulkUnitError, setBulkUnitError] = useState<string | null>(null);

  const [bulkTopicOpen, setBulkTopicOpen] = useState(false);
  const [bulkTopicUnitId, setBulkTopicUnitId] = useState<number | null>(null);
  const [bulkTopicUnitName, setBulkTopicUnitName] = useState("");
  const [bulkTopicRows, setBulkTopicRows] = useState<BulkTopicRow[]>([{ id: "1", ad: "", kod: "" }]);
  const [bulkTopicLoading, setBulkTopicLoading] = useState(false);
  const [bulkTopicError, setBulkTopicError] = useState<string | null>(null);

  // ───── Import ─────
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{ units: number; topics: number; contents: number } | null>(null);

  // ───── Duplicate ─────
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [duplicateForm, setDuplicateForm] = useState({ ad: "", kod: "" });
  const [duplicateLoading, setDuplicateLoading] = useState(false);

  // ───── Toast ─────
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string, type: Toast["type"] = "success") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  // ───── Confirm dialog (replaces window.confirm) ─────
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const closeConfirmDialog = useCallback(() => {
    if (!confirmLoading) setConfirmDialog(null);
  }, [confirmLoading]);
  const executeConfirmDialog = useCallback(async () => {
    if (!confirmDialog || confirmLoading) return;
    setConfirmLoading(true);
    try {
      await confirmDialog.onConfirm();
    } finally {
      setConfirmLoading(false);
      setConfirmDialog(null);
    }
  }, [confirmDialog, confirmLoading]);

  // ═══════ FETCH ═══════
  // Arama istemci tarafında (filteredBooks); her tuşta API çağırmak worker timeout üretir.
  const booksAbortRef = useRef<AbortController | null>(null);
  const fetchBooksList = useCallback(async () => {
    booksAbortRef.current?.abort();
    const ac = new AbortController();
    booksAbortRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchBooks(
        {
          ders: filterDers || undefined,
          sinif_seviyesi: filterSinif || undefined,
          book_type: filterBookType || undefined,
          yayin_yili: filterYayinYili || undefined,
          publisher: filterPublisher || undefined,
          icerik_tamamlandi: filterIcerikTamamlandi || undefined,
        },
        { signal: ac.signal },
      );
      if (ac.signal.aborted) return;
      if (result.success && result.data) {
        const list = result.data as ResourceBook[];
        setBooks(list);
        setSelectedBook((prev) => (prev ? list.find((b) => b.id === prev.id) ?? prev : null));
      }
      else setError(result.error || "Kitaplar yüklenemedi");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (ac.signal.aborted) return;
      setError("Kitaplar yüklenirken hata oluştu");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, [filterDers, filterSinif, filterBookType, filterYayinYili, filterPublisher, filterIcerikTamamlandi]);

  const fetchMetadata = useCallback(async () => {
    try {
      const [d, s, b, p] = await Promise.all([
        fetchDersler(),
        fetchSinifSeviyeleri(),
        fetchBookTypes(),
        fetchPublishers({ aktif: "true" }),
      ]);
      if (d.success && d.data) setDersler(d.data);
      if (s.success && s.data) setSinifSeviyeleri(s.data);
      if (b.success && b.data) setBookTypes(b.data);
      if (p.success && p.data) {
        const raw = Array.isArray(p.data)
          ? p.data
          : (Array.isArray(p.data.results) ? p.data.results : []);
        const list = [...raw].sort((a, b) => String(a.ad || "").localeCompare(String(b.ad || ""), "tr"));
        setPublishers(list);
      }
    } catch {
      console.error("Metadata yüklenemedi");
    }
  }, []);

  const fetchBookStructureData = useCallback(async (
    bookId: number,
    opts?: {
      /** true: kitap ilk açılışta tümünü aç; false/undefined: mevcut açık/kapalı durumunu koru */
      resetExpand?: boolean;
      /** Yenileme sonrası açık tutulacak ünite */
      ensureUnitId?: number;
      /** Yenileme sonrası açık tutulacak konu */
      ensureTopicId?: number;
    },
  ) => {
    const reqId = ++structureRequestRef.current;
    // İlk açılışta skeleton; yenilemede skeleton gösterme (scroll sıfırlanmasın)
    const showLoading = opts?.resetExpand === true;
    if (showLoading) setLoadingStructure(true);
    const windowScrollY = typeof window !== "undefined" ? window.scrollY : 0;
    try {
      const result = await fetchBookStructure(bookId);
      if (reqId !== structureRequestRef.current) return;
      if (result.success && result.data) {
        const structure = result.data as unknown as ResourceBook;
        setBookStructure(structure);
        const unitIds = (structure.units || []).map((u) => u.id);
        const topicIds = (structure.units || []).flatMap((u) => (u.topics || []).map((t) => t.id));
        if (opts?.resetExpand) {
          setExpandedUnits(unitIds);
          setExpandedTopics(topicIds);
        } else {
          // Kapalı sekmeleri yeniden açma; silinen id'leri temizle
          setExpandedUnits((prev) => {
            const next = prev.filter((id) => unitIds.includes(id));
            if (opts?.ensureUnitId && unitIds.includes(opts.ensureUnitId) && !next.includes(opts.ensureUnitId)) {
              next.push(opts.ensureUnitId);
            }
            return next;
          });
          setExpandedTopics((prev) => {
            const next = prev.filter((id) => topicIds.includes(id));
            if (opts?.ensureTopicId && topicIds.includes(opts.ensureTopicId) && !next.includes(opts.ensureTopicId)) {
              next.push(opts.ensureTopicId);
            }
            return next;
          });
        }
      } else {
        setBookStructure(null);
        setExpandedUnits([]);
        setExpandedTopics([]);
        showToast(
          `❌ ${result.error || "Kitap yapısı yüklenemedi. Şube seçimini kontrol edin."}`,
          "error"
        );
      }
    } catch {
      if (reqId !== structureRequestRef.current) return;
      setBookStructure(null);
      showToast("❌ Kitap yapısı yüklenemedi", "error");
    } finally {
      if (reqId === structureRequestRef.current) {
        if (showLoading) setLoadingStructure(false);
        // Drawer/modal kapanınca pencere kaymasını geri al
        if (!showLoading && typeof window !== "undefined") {
          requestAnimationFrame(() => {
            window.scrollTo(window.scrollX, windowScrollY);
          });
        }
      }
    }
  }, [showToast]);

  useEffect(() => {
    if (!initialized || !activeSube?.id) return;
    if (!skipBookList) fetchBooksList();
    fetchMetadata();
  }, [initialized, activeSube?.id, fetchBooksList, fetchMetadata, skipBookList]);

  useEffect(() => {
    // Şube değişince seçimi temizle (eski şube kitabı/yapısı kalmasın)
    if (!bookId) {
      setSelectedBook(null);
      setBookStructure(null);
      setExpandedUnits([]);
      setExpandedTopics([]);
      structureRequestRef.current += 1;
    }
  }, [activeSube?.id, bookId]);

  // Yapı sayfası: kitabı id ile yükle
  useEffect(() => {
    if (!bookId || !initialized || !activeSube?.id) {
      if (!bookId) setLoadingBookDetail(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingBookDetail(true);
      setBookDetailError(null);
      try {
        const result = await fetchBook(bookId);
        if (cancelled) return;
        if (result.success && result.data) {
          setSelectedBook(result.data as ResourceBook);
        } else {
          setSelectedBook(null);
          setBookStructure(null);
          setBookDetailError(result.error || "Kitap bulunamadı");
        }
      } catch {
        if (!cancelled) {
          setSelectedBook(null);
          setBookDetailError("Kitap yüklenirken hata oluştu");
        }
      } finally {
        if (!cancelled) setLoadingBookDetail(false);
      }
    })();
    return () => { cancelled = true; };
  }, [bookId, initialized, activeSube?.id]);

  useEffect(() => {
    if (selectedBook?.id) fetchBookStructureData(selectedBook.id, { resetExpand: true });
    // Yalnızca kitap değişince tümünü aç; yapı yenilemede resetExpand kullanılmaz
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBook?.id]);

  // ═══════ TOGGLE ═══════
  const toggleUnit = (id: number) => setExpandedUnits(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const toggleTopic = (id: number) => setExpandedTopics(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const expandAll = () => {
    if (!bookStructure?.units) return;
    const uIds = bookStructure.units.map(u => u.id);
    const tIds = bookStructure.units.flatMap(u => (u.topics || []).map(t => t.id));
    setExpandedUnits(uIds);
    setExpandedTopics(tIds);
  };
  const collapseAll = () => { setExpandedUnits([]); setExpandedTopics([]); };

  // ═══════ BOOK TYPE ═══════
  const resetBookTypeForm = () => setBookTypeForm({ ...INITIAL_BOOKTYPE_FORM });

  const openBookTypeForEdit = (bt: BookType) => {
    setBookTypeForm({ id: bt.id, kod: bt.kod, ad: bt.ad, renk: bt.renk, ikon: bt.ikon, sira: (bt as BookType & { sira?: number }).sira ?? 0 });
  };

  const saveBookType = async () => {
    if (!bookTypeForm.kod || !bookTypeForm.ad) { showToast("❌ Kod ve Ad alanları zorunludur", "error"); return; }
    setBookTypeLoading(true);
    try {
      const payload = { kod: bookTypeForm.kod, ad: bookTypeForm.ad, renk: bookTypeForm.renk, ikon: bookTypeForm.ikon, sira: bookTypeForm.sira };
      const result = bookTypeForm.id !== null
        ? await updateBookType(bookTypeForm.id, payload)
        : await createBookType(payload);
      if (result.success) { resetBookTypeForm(); fetchMetadata(); showToast("✅ Kitap türü kaydedildi"); }
      else showToast(`❌ ${formatApiError(result.error, "Kayıt hatası")}`, "error");
    } catch { showToast("❌ Kayıt sırasında hata oluştu", "error"); }
    finally { setBookTypeLoading(false); }
  };

  const deleteBookTypeHandler = (id: number) => {
    setConfirmDialog({
      title: "Kitap Türünü Sil",
      message: "Bu türü silmek istediğinize emin misiniz?\nBu işlem geri alınamaz.",
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        try {
          const result = await deleteBookType(id);
          if (result.success) { fetchMetadata(); showToast("✅ Tür silindi"); }
          else showToast(`❌ ${formatApiError(result.error, "Silme hatası")}`, "error");
        } catch { showToast("❌ Silme hatası", "error"); }
      },
    });
  };

  // ═══════ DRAWER OPEN ═══════
  const pendingKapakRef = useRef<File | null>(null);

  const resetBookForm = () => {
    setBookForm({ ...INITIAL_BOOK_FORM, yayin_yili: String(CURRENT_YEAR) });
    setEditingId(null);
  };
  const resetUnitForm = () => setUnitForm({ ...INITIAL_UNIT_FORM, book: selectedBook?.id || null });
  const resetTopicForm = () => setTopicForm({ ...INITIAL_TOPIC_FORM });
  const resetContentForm = () => setContentForm({ ...INITIAL_CONTENT_FORM });

  const openBookDrawer = (action: "create" | "edit", book?: ResourceBook) => {
    setDrawerMode("book"); setDrawerAction(action); setDrawerError(null);
    pendingKapakRef.current = null;
    if (action === "edit" && book) {
      setEditingId(book.id);
      const levels = book.sinif_seviyeleri?.length
        ? book.sinif_seviyeleri
        : book.sinif_seviyesi
          ? [book.sinif_seviyesi]
          : [];
      setBookForm({
        ad: book.ad, kod: book.kod, book_type: String(book.book_type),
        ders: String(book.ders), sinif_seviyeleri: levels,
        publisher: book.publisher ?? null,
        yayinevi: book.yayinevi || "", yazar: book.yazar || "",
        yayin_yili: book.yayin_yili ? String(book.yayin_yili) : String(CURRENT_YEAR),
        toplam_sayfa: book.toplam_sayfa ? String(book.toplam_sayfa) : "",
        zorluk_min: book.zorluk_min != null ? String(book.zorluk_min) : "",
        zorluk_max: book.zorluk_max != null ? String(book.zorluk_max) : "",
        isbn: book.isbn || "", kapak_url: book.kapak_url || "", aciklama: book.aciklama || "",
        aktif_mi: book.aktif_mi, icerik_tamamlandi_mi: book.icerik_tamamlandi_mi ?? false, sira: book.sira ?? 0,
      });
    } else {
      resetBookForm();
    }
    setDrawerOpen(true);
  };

  const openUnitDrawer = (action: "create" | "edit", unit?: ResourceUnit) => {
    setDrawerMode("unit"); setDrawerAction(action); setDrawerError(null);
    if (action === "edit" && unit) {
      setUnitForm({ id: unit.id, book: selectedBook?.id || null, ad: unit.ad, kod: unit.kod, sira: unit.sira, aciklama: unit.aciklama || "", aktif_mi: unit.aktif_mi });
    } else resetUnitForm();
    setDrawerOpen(true);
  };

  const openTopicDrawer = (action: "create" | "edit", unitId: number, topic?: ResourceTopic) => {
    setDrawerMode("topic"); setDrawerAction(action); setDrawerError(null);
    if (action === "edit" && topic) {
      setTopicForm({ id: topic.id, unit: unitId, ad: topic.ad, kod: topic.kod, sira: topic.sira, aciklama: topic.aciklama || "", aktif_mi: topic.aktif_mi });
    } else setTopicForm({ ...INITIAL_TOPIC_FORM, unit: unitId });
    setDrawerOpen(true);
  };

  const openContentDrawer = (action: "create" | "edit", topicId: number, content?: ResourceContent) => {
    setDrawerMode("content"); setDrawerAction(action); setDrawerError(null);
    if (action === "edit" && content) {
      setContentForm({
        id: content.id, topic: topicId, ad: content.ad, content_type: content.content_type,
        sira: content.sira,
        question_count: content.question_count != null ? String(content.question_count) : "",
        difficulty: content.difficulty || "MIXED",
        page_start: content.page_start != null ? String(content.page_start) : "",
        page_end: content.page_end != null ? String(content.page_end) : "",
        estimated_minutes: content.estimated_minutes != null ? String(content.estimated_minutes) : "",
        video_url: content.video_url || "",
        video_duration: content.video_duration != null ? String(content.video_duration) : "",
        aciklama: content.aciklama || "",
        aktif_mi: content.aktif_mi,
      });
    } else setContentForm({ ...INITIAL_CONTENT_FORM, topic: topicId });
    setDrawerOpen(true);
  };

  // ═══════ SAVE HANDLERS ═══════
  const setPendingKapakFile = (file: File | null) => {
    pendingKapakRef.current = file;
  };

  const handleUploadKapak = async (file: File): Promise<string | null> => {
    if (!editingId) return null;
    const result = await uploadBookKapak(editingId, file);
    if (!result.success) {
      setDrawerError(result.error || "Kapak yüklenemedi");
      showToast(`❌ ${result.error || "Kapak yüklenemedi"}`, "error");
      return null;
    }
    // apiPostForm { success, data: { kapak_url } } veya düz gövde
    const payload = result.data as { kapak_url?: string } | undefined;
    const url =
      payload?.kapak_url
      || (result as { kapak_url?: string }).kapak_url
      || "";
    const withBust = url ? `${url.split("?")[0]}?t=${Date.now()}` : "";
    await fetchBooksList();
    showToast("✅ Kapak yüklendi");
    return withBust || url || null;
  };

  const handleDeleteKapak = async (): Promise<boolean> => {
    if (!editingId) return false;
    const result = await deleteBookKapak(editingId);
    if (!result.success) {
      setDrawerError(result.error || "Kapak silinemedi");
      showToast(`❌ ${result.error || "Kapak silinemedi"}`, "error");
      return false;
    }
    fetchBooksList();
    showToast("✅ Kapak kaldırıldı");
    return true;
  };

  const handleSaveBook = async () => {
    setDrawerLoading(true); setDrawerError(null);
    try {
      if (!bookForm.ad.trim()) {
        setDrawerError("Kitap adı zorunludur.");
        setDrawerLoading(false);
        return;
      }
      if (!bookForm.book_type) {
        setDrawerError("Kitap türü seçin.");
        setDrawerLoading(false);
        return;
      }
      if (!bookForm.ders) {
        setDrawerError("Ders seçin.");
        setDrawerLoading(false);
        return;
      }
      if (!bookForm.sinif_seviyeleri.length) {
        setDrawerError("En az bir sınıf seviyesi seçin.");
        setDrawerLoading(false);
        return;
      }
      const body = {
        ad: bookForm.ad.trim(),
        book_type: parseInt(bookForm.book_type, 10),
        ders: parseInt(bookForm.ders, 10),
        sinif_seviyeleri: bookForm.sinif_seviyeleri,
        sinif_seviyesi: bookForm.sinif_seviyeleri[0],
        publisher: bookForm.publisher,
        yazar: bookForm.yazar,
        yayin_yili: bookForm.yayin_yili ? parseInt(bookForm.yayin_yili, 10) : null,
        toplam_sayfa: bookForm.toplam_sayfa ? parseInt(bookForm.toplam_sayfa, 10) : null,
        zorluk_min: bookForm.zorluk_min !== "" ? parseInt(bookForm.zorluk_min, 10) : null,
        zorluk_max: bookForm.zorluk_max !== "" ? parseInt(bookForm.zorluk_max, 10) : null,
        isbn: bookForm.isbn,
        aciklama: bookForm.aciklama,
        aktif_mi: bookForm.aktif_mi,
        icerik_tamamlandi_mi: bookForm.icerik_tamamlandi_mi,
        sira: bookForm.sira,
      };
      const result = editingId
        ? await updateBook(editingId, body)
        : await createBook(body);
      if (result.success) {
        const newId = editingId || result.data?.id;
        const pending = pendingKapakRef.current;
        if (newId && pending) {
          const kapakResult = await uploadBookKapak(newId, pending);
          pendingKapakRef.current = null;
          if (!kapakResult.success) {
            showToast(`⚠️ Kitap kaydedildi ancak kapak yüklenemedi: ${kapakResult.error || ""}`, "error");
          }
        }
        setDrawerOpen(false);
        if (!skipBookList) fetchBooksList();
        if (editingId && selectedBook?.id === editingId) {
          const refreshed = await fetchBook(editingId);
          if (refreshed.success && refreshed.data) {
            setSelectedBook(refreshed.data as ResourceBook);
          }
          fetchBookStructureData(selectedBook.id);
        }
        notifyResourcesChanged({ type: editingId ? "book-update" : "book-create" });
        showToast(`✅ Kitap ${editingId ? "güncellendi" : "oluşturuldu"}`);
      } else setDrawerError(formatApiError(result.error, "Kayıt hatası"));
    } catch { setDrawerError("Kayıt sırasında hata oluştu"); }
    finally { setDrawerLoading(false); }
  };

  const buildUnitPayload = () => {
    const { id, kod, book, ...rest } = unitForm;
    return { ...rest, ad: toTitleCaseTr(rest.ad || ""), book: selectedBook?.id };
  };

  const handleSaveUnit = async () => {
    setDrawerLoading(true); setDrawerError(null);
    try {
      if (!selectedBook?.id) {
        setDrawerError("Kitap seçilmedi");
        setDrawerLoading(false);
        return;
      }
      if (!unitForm.ad.trim()) {
        setDrawerError("Ünite adı zorunludur.");
        setDrawerLoading(false);
        return;
      }
      const titled = toTitleCaseTr(unitForm.ad || "");
      if (titled !== unitForm.ad) setUnitForm({ ...unitForm, ad: titled });
      const payload = { ...buildUnitPayload(), ad: titled };
      const result = unitForm.id
        ? await updateUnit(unitForm.id, payload)
        : await createUnit(payload as Parameters<typeof createUnit>[0]);
      if (result.success) {
        setDrawerOpen(false);
        if (selectedBook) {
          const newUnitId = result.data?.id;
          fetchBookStructureData(selectedBook.id, {
            ensureUnitId: typeof newUnitId === "number" ? newUnitId : undefined,
          });
        }
        showToast("✅ Ünite kaydedildi");
      }
      else setDrawerError(formatApiError(result.error, "Kayıt hatası"));
    } catch { setDrawerError("Kayıt sırasında hata oluştu"); }
    finally { setDrawerLoading(false); }
  };

  const handleSaveTopic = async () => {
    setDrawerLoading(true); setDrawerError(null);
    try {
      if (!topicForm.ad.trim()) {
        setDrawerError("Konu adı zorunludur.");
        setDrawerLoading(false);
        return;
      }
      const titled = toTitleCaseTr(topicForm.ad || "");
      if (titled !== topicForm.ad) setTopicForm({ ...topicForm, ad: titled });
      const { id, kod, unit, ...rest } = topicForm;
      const topicPayload = { ...rest, ad: titled, unit: unit ?? undefined };
      const result = topicForm.id
        ? await updateTopic(topicForm.id, topicPayload)
        : await createTopic(topicPayload as Parameters<typeof createTopic>[0]);
      if (result.success) {
        setDrawerOpen(false);
        if (selectedBook) {
          fetchBookStructureData(selectedBook.id, {
            ensureUnitId: unit ?? undefined,
            ensureTopicId: typeof result.data?.id === "number" ? result.data.id : undefined,
          });
        }
        showToast("✅ Konu kaydedildi");
      }
      else setDrawerError(formatApiError(result.error, "Kayıt hatası"));
    } catch { setDrawerError("Kayıt sırasında hata oluştu"); }
    finally { setDrawerLoading(false); }
  };

  const handleSaveContent = async () => {
    setDrawerLoading(true); setDrawerError(null);
    try {
      if (!contentForm.ad.trim()) {
        setDrawerError("İçerik adı zorunludur.");
        setDrawerLoading(false);
        return;
      }
      const body = {
        ...contentForm,
        ad: contentForm.ad.trim(),
        question_count: contentForm.question_count !== "" ? parseInt(contentForm.question_count, 10) : null,
        page_start: contentForm.page_start !== "" ? parseInt(contentForm.page_start, 10) : null,
        page_end: contentForm.page_end !== "" ? parseInt(contentForm.page_end, 10) : null,
        estimated_minutes: contentForm.estimated_minutes !== "" ? parseInt(contentForm.estimated_minutes, 10) : null,
        video_duration: contentForm.video_duration !== "" ? parseInt(contentForm.video_duration, 10) : null,
      };
      const result = contentForm.id
        ? await updateContent(contentForm.id, body)
        : await createContent(body as Parameters<typeof createContent>[0]);
      if (result.success) {
        setDrawerOpen(false);
        if (selectedBook) {
          const topicId = contentForm.topic ?? undefined;
          const unitId = topicId
            ? bookStructure?.units?.find((u) => (u.topics || []).some((t) => t.id === topicId))?.id
            : undefined;
          fetchBookStructureData(selectedBook.id, {
            ensureUnitId: unitId,
            ensureTopicId: topicId,
          });
        }
        showToast("✅ İçerik kaydedildi");
      }
      else setDrawerError(formatApiError(result.error, "Kayıt hatası"));
    } catch { setDrawerError("Kayıt sırasında hata oluştu"); }
    finally { setDrawerLoading(false); }
  };

  const handleDrawerSave = () => {
    if (drawerMode === "book") handleSaveBook();
    else if (drawerMode === "unit") handleSaveUnit();
    else if (drawerMode === "topic") handleSaveTopic();
    else if (drawerMode === "content") handleSaveContent();
  };

  // ═══════ DELETE HANDLERS ═══════
  const handleDeleteBook = (bookId: number, onDeleted?: () => void) => {
    setConfirmDialog({
      title: "Kitabı Sil",
      message: "Bu kitabı silmek istediğinize emin misiniz?\nTüm üniteler, konular ve içerikler de silinecektir.\n(Öğrencilere atanmış bir kaynaksa silme engellenir — bunun yerine arşivleyebilirsiniz.)",
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        try {
          const result = await deleteBook(bookId);
          if (result.success) {
            if (!skipBookList) fetchBooksList();
            if (selectedBook?.id === bookId) { setSelectedBook(null); setBookStructure(null); }
            notifyResourcesChanged({ type: "book-delete" });
            showToast("✅ Kitap silindi");
            onDeleted?.();
          } else {
            showToast(`❌ ${formatApiError(result.error, "Silme hatası")}`, "error");
          }
        } catch {
          showToast("❌ Silme sırasında hata oluştu", "error");
        }
      },
    });
  };

  const handleDeleteUnit = (unitId: number) => {
    setConfirmDialog({
      title: "Üniteyi Sil",
      message: "Bu üniteyi ve altındaki tüm konu ve içerikleri silmek istediğinize emin misiniz?",
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        try {
          const result = await deleteUnit(unitId);
          if (result.success) { if (selectedBook) fetchBookStructureData(selectedBook.id); showToast("✅ Ünite silindi"); }
          else showToast(`❌ ${formatApiError(result.error, "Ünite silinemedi")}`, "error");
        } catch { showToast("❌ Silme hatası", "error"); }
      },
    });
  };

  const handleDeleteTopic = (topicId: number) => {
    setConfirmDialog({
      title: "Konuyu Sil",
      message: "Bu konuyu ve altındaki tüm içerikleri silmek istediğinize emin misiniz?",
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        try {
          const result = await deleteTopic(topicId);
          if (result.success) { if (selectedBook) fetchBookStructureData(selectedBook.id); showToast("✅ Konu silindi"); }
          else showToast(`❌ ${formatApiError(result.error, "Konu silinemedi")}`, "error");
        } catch { showToast("❌ Silme hatası", "error"); }
      },
    });
  };

  const handleDeleteContent = (contentId: number) => {
    setConfirmDialog({
      title: "İçeriği Sil",
      message: "Bu içeriği silmek istediğinize emin misiniz?",
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        try {
          const result = await deleteContent(contentId);
          if (result.success) { if (selectedBook) fetchBookStructureData(selectedBook.id); showToast("✅ İçerik silindi"); }
          else showToast(`❌ ${formatApiError(result.error, "İçerik silinemedi")}`, "error");
        } catch { showToast("❌ Silme hatası", "error"); }
      },
    });
  };

  // ═══════ DUPLICATE BOOK ═══════
  const openDuplicateModal = (book: ResourceBook) => {
    setDuplicateForm({ ad: `${book.ad} (Kopya)`, kod: `${book.kod}_COPY` });
    setDuplicateModalOpen(true);
  };

  const handleDuplicateBook = async () => {
    if (!selectedBook) return;
    setDuplicateLoading(true);
    try {
      const result = await duplicateBook(selectedBook.id, duplicateForm);
      if (result.success) {
        setDuplicateModalOpen(false);
        fetchBooksList();
        notifyResourcesChanged({ type: "book-duplicate" });
        showToast(`✅ ${result.message || "Kitap kopyalandı"}`);
      } else showToast(`❌ ${result.error || "Kopyalama hatası"}`, "error");
    } catch { showToast("❌ Kopyalama sırasında hata oluştu", "error"); }
    finally { setDuplicateLoading(false); }
  };

  // ═══════ DUPLICATE UNIT / TOPIC ═══════
  const [structureDupOpen, setStructureDupOpen] = useState(false);
  const [structureDupKind, setStructureDupKind] = useState<"unit" | "topic" | null>(null);
  const [structureDupId, setStructureDupId] = useState<number | null>(null);
  const [structureDupSourceName, setStructureDupSourceName] = useState("");
  const [structureDupHint, setStructureDupHint] = useState("");
  const [structureDupForm, setStructureDupForm] = useState({ ad: "", kod: "" });
  const [structureDupLoading, setStructureDupLoading] = useState(false);

  const openDuplicateUnitModal = (unit: ResourceUnit) => {
    const topicN = unit.topic_count ?? unit.topics?.length ?? 0;
    const contentN = (unit.topics || []).reduce(
      (sum, t) => sum + (t.content_count ?? t.contents?.length ?? 0),
      0,
    );
    setStructureDupKind("unit");
    setStructureDupId(unit.id);
    setStructureDupSourceName(unit.ad);
    setStructureDupHint(
      contentN > 0
        ? `${topicN} konu, ${contentN} içerik kopyalanacak`
        : `${topicN} konu ve altındaki içerikler kopyalanacak`,
    );
    setStructureDupForm({ ad: `${unit.ad} (Kopya)`, kod: "" });
    setStructureDupOpen(true);
  };

  const openDuplicateTopicModal = (topic: ResourceTopic) => {
    const contentN = topic.content_count ?? topic.contents?.length ?? 0;
    setStructureDupKind("topic");
    setStructureDupId(topic.id);
    setStructureDupSourceName(topic.ad);
    setStructureDupHint(`${contentN} içerik kopyalanacak`);
    setStructureDupForm({ ad: `${topic.ad} (Kopya)`, kod: "" });
    setStructureDupOpen(true);
  };

  const handleDuplicateContent = async (topicId: number, content: ResourceContent) => {
    if (!selectedBook) return;
    try {
      const result = await duplicateContent(content.id);
      if (result.success) {
        const unitId = bookStructure?.units?.find((u) =>
          (u.topics || []).some((t) => t.id === topicId),
        )?.id;
        await fetchBookStructureData(selectedBook.id, {
          ensureUnitId: unitId,
          ensureTopicId: topicId,
        });
        showToast(`✅ ${result.message || "Çoğaltıldı"}`);
      } else {
        const err =
          typeof result.error === "string" ? result.error : "Çoğaltma hatası";
        showToast(`❌ ${err}`, "error");
      }
    } catch {
      showToast("❌ Çoğaltma sırasında hata oluştu", "error");
    }
  };

  const handleUpdateQuestionCount = async (contentId: number, questionCount: number) => {
    const prev = bookStructure;
    // Optimistic UI
    setBookStructure((current) => {
      if (!current?.units) return current;
      return {
        ...current,
        units: current.units.map((u) => ({
          ...u,
          topics: (u.topics || []).map((t) => ({
            ...t,
            contents: (t.contents || []).map((c) =>
              c.id === contentId ? { ...c, question_count: questionCount } : c,
            ),
          })),
        })),
      };
    });
    try {
      const result = await patchContent(contentId, { question_count: questionCount });
      if (result.success) {
        showToast(`✅ Soru sayısı: ${questionCount}`);
        return true;
      }
      setBookStructure(prev);
      const err =
        typeof result.error === "string"
          ? result.error
          : typeof result.error === "object" && result.error
            ? JSON.stringify(result.error)
            : "Güncellenemedi";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      setBookStructure(prev);
      showToast("❌ Soru sayısı güncellenemedi", "error");
      return false;
    }
  };

  const handleUpdateContentAd = async (contentId: number, ad: string) => {
    const trimmed = ad.trim();
    if (!trimmed) return false;
    const prev = bookStructure;
    setBookStructure((current) => {
      if (!current?.units) return current;
      return {
        ...current,
        units: current.units.map((u) => ({
          ...u,
          topics: (u.topics || []).map((t) => ({
            ...t,
            contents: (t.contents || []).map((c) =>
              c.id === contentId ? { ...c, ad: trimmed } : c,
            ),
          })),
        })),
      };
    });
    try {
      const result = await patchContent(contentId, { ad: trimmed });
      if (result.success) {
        showToast(`✅ Ad güncellendi: ${trimmed}`);
        return true;
      }
      setBookStructure(prev);
      const err =
        typeof result.error === "string"
          ? result.error
          : typeof result.error === "object" && result.error
            ? JSON.stringify(result.error)
            : "Güncellenemedi";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      setBookStructure(prev);
      showToast("❌ İçerik adı güncellenemedi", "error");
      return false;
    }
  };

  const handleBulkTransferContents = async (
    contentIds: number[],
    targetTopicId: number,
    mode: "copy" | "move",
  ) => {
    if (!selectedBook || !contentIds.length) return false;
    try {
      const result = await bulkTransferContents({
        content_ids: contentIds,
        target_topic_id: targetTopicId,
        mode,
      });
      if (result.success) {
        await fetchBookStructureData(selectedBook.id, { ensureTopicId: targetTopicId });
        showToast(`✅ ${result.message || (mode === "copy" ? "Kopyalandı" : "Taşındı")}`);
        return true;
      }
      const err = typeof result.error === "string" ? result.error : "İşlem başarısız";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      showToast("❌ Toplu aktarım sırasında hata oluştu", "error");
      return false;
    }
  };

  const handleBulkDeleteContents = async (contentIds: number[]) => {
    if (!selectedBook || !contentIds.length) return false;
    try {
      const result = await bulkDeleteContents(contentIds);
      if (result.success) {
        await fetchBookStructureData(selectedBook.id);
        showToast(`✅ ${result.message || "Silindi"}`);
        return true;
      }
      const err = typeof result.error === "string" ? result.error : "Silinemedi";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      showToast("❌ Toplu silme sırasında hata oluştu", "error");
      return false;
    }
  };

  const handleBulkPrefixNames = async (
    contentIds: number[],
    prefix: string,
    withNumber: boolean,
    startNumber: number,
  ) => {
    if (!selectedBook || !contentIds.length || !prefix.trim()) return false;
    try {
      const result = await bulkPrefixContentNames({
        content_ids: contentIds,
        prefix: prefix.trim(),
        with_number: withNumber,
        start_number: startNumber,
      });
      if (result.success) {
        await fetchBookStructureData(selectedBook.id);
        showToast(`✅ ${result.message || "Ön başlık eklendi"}`);
        return true;
      }
      const err = typeof result.error === "string" ? result.error : "Uygulanamadı";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      showToast("❌ Ön başlık eklenirken hata oluştu", "error");
      return false;
    }
  };

  const handleGroupContentsIntoTopic = async (
    contentIds: number[],
    ad: string,
    kod?: string,
  ) => {
    if (!selectedBook || !contentIds.length || !ad.trim()) return false;
    try {
      const result = await groupContentsIntoTopic({
        content_ids: contentIds,
        ad: ad.trim(),
        ...(kod?.trim() ? { kod: kod.trim() } : {}),
      });
      if (result.success && result.data) {
        await fetchBookStructureData(selectedBook.id, {
          ensureUnitId: result.data.unit_id,
          ensureTopicId: result.data.id,
        });
        showToast(`✅ ${result.message || "Konu oluşturuldu"}`);
        return true;
      }
      const err = typeof result.error === "string" ? result.error : "İşlem başarısız";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      showToast("❌ Konu altında toplama sırasında hata oluştu", "error");
      return false;
    }
  };

  const handleMoveTopic = async (
    topicId: number,
    targetUnitId: number,
    mode: "move" | "copy" = "move",
  ) => {
    if (!selectedBook) return false;
    try {
      const result = await moveTopic(topicId, targetUnitId, mode);
      if (result.success && result.data) {
        await fetchBookStructureData(selectedBook.id, {
          ensureUnitId: result.data.unit_id,
          ensureTopicId: result.data.id,
        });
        showToast(`✅ ${result.message || (mode === "copy" ? "Konu kopyalandı" : "Konu taşındı")}`);
        return true;
      }
      const err = typeof result.error === "string" ? result.error : "İşlem başarısız";
      showToast(`❌ ${err}`, "error");
      return false;
    } catch {
      showToast("❌ Konu aktarımı sırasında hata oluştu", "error");
      return false;
    }
  };

  const handleStructureDuplicate = async () => {
    if (!structureDupKind || !structureDupId || !structureDupForm.ad.trim()) return;
    setStructureDupLoading(true);
    try {
      const payload = {
        ad: structureDupForm.ad.trim(),
        ...(structureDupForm.kod.trim() ? { kod: structureDupForm.kod.trim() } : {}),
      };
      const result =
        structureDupKind === "unit"
          ? await duplicateUnit(structureDupId, payload)
          : await duplicateTopic(structureDupId, payload);
      if (result.success) {
        setStructureDupOpen(false);
        if (selectedBook) {
          const ensureUnitId =
            structureDupKind === "topic"
              ? bookStructure?.units?.find((u) =>
                  (u.topics || []).some((t) => t.id === structureDupId),
                )?.id
              : typeof result.data?.id === "number"
                ? result.data.id
                : undefined;
          const ensureTopicId =
            structureDupKind === "topic" && typeof result.data?.id === "number"
              ? result.data.id
              : undefined;
          fetchBookStructureData(selectedBook.id, { ensureUnitId, ensureTopicId });
        }
        showToast(`✅ ${result.message || "Kopyalandı"}`);
      } else {
        const err =
          typeof result.error === "string"
            ? result.error
            : "Kopyalama hatası";
        showToast(`❌ ${err}`, "error");
      }
    } catch {
      showToast("❌ Kopyalama sırasında hata oluştu", "error");
    } finally {
      setStructureDupLoading(false);
    }
  };

  // ═══════ REORDER (drag-drop) ═══════
  const reorderUnitsHandler = async (orderedIds: number[]) => {
    try {
      const result = await reorderUnits(orderedIds);
      if (result.success && selectedBook) fetchBookStructureData(selectedBook.id);
    } catch { showToast("❌ Sıralama hatası", "error"); }
  };

  const reorderTopicsHandler = async (orderedIds: number[]) => {
    try {
      const result = await reorderTopics(orderedIds);
      if (result.success && selectedBook) fetchBookStructureData(selectedBook.id);
    } catch { showToast("❌ Sıralama hatası", "error"); }
  };

  const reorderContentsHandler = async (orderedIds: number[]) => {
    try {
      const result = await reorderContents(orderedIds);
      if (result.success && selectedBook) fetchBookStructureData(selectedBook.id);
    } catch { showToast("❌ Sıralama hatası", "error"); }
  };

  // ═══════ BULK TESTS ═══════
  const bulkTestPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bulkTestPreviewRequestRef = useRef(0);

  const refreshBulkTestPreview = useCallback(async (topicId: number, form: BulkTestFormState) => {
    const count = parseInt(form.count, 10);
    if (!topicId || !count || count < 1) {
      setBulkTestPreview([]);
      setBulkTestRows([]);
      setBulkTestPreviewLoading(false);
      return;
    }
    if (form.namingMode === "series" && !form.templatePrefix.trim()) {
      setBulkTestPreview([]);
      setBulkTestRows([]);
      setBulkTestPreviewLoading(false);
      return;
    }

    const requestId = ++bulkTestPreviewRequestRef.current;
    setBulkTestPreviewLoading(true);
    try {
      const result = await fetchNextTestBatch({
        topic: topicId,
        count,
        mode: form.namingMode,
        prefix: form.namingMode === "series" ? form.templatePrefix.trim() : undefined,
        start: form.startMode === "auto" ? "auto" : parseInt(form.startNumber, 10) || 1,
      });
      if (requestId !== bulkTestPreviewRequestRef.current) return;
      if (result.success && result.data?.names) {
        setBulkTestPreview(result.data.names);
        setBulkTestRows((prev) => syncBulkTestRows(
          result.data!.names,
          prev,
          form.defaultQuestionCount,
          form.defaultDifficulty,
        ));
      } else {
        setBulkTestPreview([]);
        setBulkTestRows([]);
      }
    } catch {
      if (requestId === bulkTestPreviewRequestRef.current) {
        setBulkTestPreview([]);
        setBulkTestRows([]);
      }
    } finally {
      if (requestId === bulkTestPreviewRequestRef.current) {
        setBulkTestPreviewLoading(false);
      }
    }
  }, []);

  const scheduleBulkTestPreview = useCallback((
    topicId: number,
    form: BulkTestFormState,
    immediate = false,
  ) => {
    if (bulkTestPreviewTimerRef.current) {
      clearTimeout(bulkTestPreviewTimerRef.current);
    }
    if (immediate) {
      void refreshBulkTestPreview(topicId, form);
      return;
    }
    bulkTestPreviewTimerRef.current = setTimeout(() => {
      void refreshBulkTestPreview(topicId, form);
    }, 450);
  }, [refreshBulkTestPreview]);

  useEffect(() => () => {
    if (bulkTestPreviewTimerRef.current) clearTimeout(bulkTestPreviewTimerRef.current);
  }, []);

  const openBulkTestModal = (topicId: number, topicName: string) => {
    setBulkTestTopicId(topicId);
    setBulkTestTopicName(topicName);
    const initial = { ...INITIAL_BULK_TEST_FORM };
    setBulkTestForm(initial);
    setBulkTestPreview([]);
    setBulkTestRows([]);
    setBulkTestPreviewLoading(false);
    setBulkTestError(null);
    setBulkTestOpen(true);
    scheduleBulkTestPreview(topicId, initial, true);
  };

  const updateBulkTestForm = (next: BulkTestFormState, immediate = false) => {
    setBulkTestForm(next);
    if (bulkTestTopicId) scheduleBulkTestPreview(bulkTestTopicId, next, immediate);
  };

  const updateBulkTestRow = (index: number, field: "question_count" | "difficulty", value: string) => {
    setBulkTestRows((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  const applyDefaultQuestionToAll = () => {
    setBulkTestRows((rows) => rows.map((row) => ({
      ...row,
      question_count: bulkTestForm.defaultQuestionCount,
      difficulty: bulkTestForm.defaultDifficulty,
    })));
  };

  const submitBulkTests = async () => {
    if (!bulkTestTopicId) return;
    if (!bulkTestRows.length) {
      setBulkTestError("En az bir test eklemelisiniz");
      return;
    }
    if (bulkTestForm.namingMode === "series" && !bulkTestForm.templatePrefix.trim()) {
      setBulkTestError("Şablon adı girin");
      return;
    }
    const invalid = bulkTestRows.find((r) => !r.question_count || parseInt(r.question_count, 10) < 1);
    if (invalid) {
      setBulkTestError(`"${invalid.name}" için geçerli soru sayısı girin`);
      return;
    }
    setBulkTestLoading(true);
    setBulkTestError(null);
    try {
      const batchResult = await fetchNextTestBatch({
        topic: bulkTestTopicId,
        count: bulkTestRows.length,
        mode: bulkTestForm.namingMode,
        prefix: bulkTestForm.namingMode === "series" ? bulkTestForm.templatePrefix.trim() : undefined,
        start: bulkTestForm.startMode === "auto" ? "auto" : parseInt(bulkTestForm.startNumber, 10) || 1,
      });
      if (!batchResult.success || !batchResult.data?.names?.length) {
        setBulkTestError(batchResult.error || "Test adları üretilemedi");
        return;
      }
      const { next_sira: nextSira } = batchResult.data;
      const results = await Promise.all(bulkTestRows.map((row, i) =>
        createContent({
          topic: bulkTestTopicId,
          ad: row.name,
          content_type: "TEST_SET",
          sira: nextSira + i,
          question_count: parseInt(row.question_count, 10),
          difficulty: row.difficulty,
          aktif_mi: true,
        })
      ));
      if (results.every((r) => r.success)) {
        setBulkTestOpen(false);
        if (selectedBook) {
          const unitId = bookStructure?.units?.find((u) =>
            (u.topics || []).some((t) => t.id === bulkTestTopicId),
          )?.id;
          await fetchBookStructureData(selectedBook.id, {
            ensureUnitId: unitId,
            ensureTopicId: bulkTestTopicId,
          });
        }
        showToast(`✅ ${bulkTestRows.length} test eklendi`);
      } else {
        setBulkTestError("Bazı testler eklenemedi");
      }
    } catch {
      setBulkTestError("Testler eklenirken hata oluştu");
    } finally {
      setBulkTestLoading(false);
    }
  };

  // ═══════ BULK UNITS ═══════
  const openBulkUnitModal = () => {
    if (!selectedBook) return;
    setBulkUnitRows([{ id: "1", ad: "", kod: "" }]); setBulkUnitError(null); setBulkUnitOpen(true);
  };

  const submitBulkUnits = async () => {
    if (!selectedBook) return;
    const valid = bulkUnitRows.filter(r => r.ad.trim());
    if (!valid.length) { setBulkUnitError("En az bir ünite eklemelisiniz"); return; }
    setBulkUnitLoading(true); setBulkUnitError(null);
    try {
      const existing = bookStructure?.units?.length || selectedBook.units?.length || 0;
      let failed = 0;
      for (let i = 0; i < valid.length; i++) {
        const row = valid[i];
        const result = await createUnit({
          book: selectedBook.id,
          ad: toTitleCaseTr(row.ad),
          sira: existing + i + 1,
          aktif_mi: true,
        });
        if (!result.success) failed++;
      }
      if (failed === 0) {
        setBulkUnitOpen(false);
        await fetchBookStructureData(selectedBook.id);
        showToast(`✅ ${valid.length} ünite eklendi`);
      } else setBulkUnitError(`${failed} ünite eklenemedi`);
    } catch { setBulkUnitError("Üniteler eklenirken hata oluştu"); }
    finally { setBulkUnitLoading(false); }
  };

  // ═══════ BULK TOPICS ═══════
  const openBulkTopicModal = (unitId: number, unitName: string) => {
    setBulkTopicUnitId(unitId); setBulkTopicUnitName(unitName);
    setBulkTopicRows([{ id: "1", ad: "", kod: "" }]); setBulkTopicError(null); setBulkTopicOpen(true);
  };

  const submitBulkTopics = async () => {
    if (!bulkTopicUnitId || !selectedBook) return;
    const valid = bulkTopicRows.filter(r => r.ad.trim());
    if (!valid.length) { setBulkTopicError("En az bir konu eklemelisiniz"); return; }
    setBulkTopicLoading(true); setBulkTopicError(null);
    try {
      const unit = (bookStructure?.units || selectedBook.units)?.find(u => u.id === bulkTopicUnitId);
      const existing = unit?.topics?.length || 0;
      let failed = 0;
      for (let i = 0; i < valid.length; i++) {
        const row = valid[i];
        const result = await createTopic({
          unit: bulkTopicUnitId,
          ad: toTitleCaseTr(row.ad),
          sira: existing + i + 1,
          aktif_mi: true,
        });
        if (!result.success) failed++;
      }
      if (failed === 0) {
        setBulkTopicOpen(false);
        await fetchBookStructureData(selectedBook.id, {
          ensureUnitId: bulkTopicUnitId,
        });
        showToast(`✅ ${valid.length} konu eklendi`);
      } else setBulkTopicError(`${failed} konu eklenemedi`);
    } catch { setBulkTopicError("Konular eklenirken hata oluştu"); }
    finally { setBulkTopicLoading(false); }
  };

  // ═══════ IMPORT ═══════
  const handleImportStructure = async () => {
    if (!selectedBook || !importText.trim()) return;
    setImportLoading(true); setImportError(null); setImportResult(null);
    try {
      const lines = importText.trim().split("\n").filter(l => l.trim());
      let unitCount = 0, topicCount = 0, contentCount = 0;
      let currentUnitId: number | null = null;
      let currentTopicId: number | null = null;
      let unitOrder = (bookStructure?.units?.length || 0) + 1;
      let topicOrder = 1;
      let contentOrder = 1;

      for (const line of lines) {
        const trimmed = line.trim();
        const tabCount = line.split("\t").length - 1;
        const indent = line.length - line.trimStart().length;
        const level = tabCount > 0 ? tabCount : Math.floor(indent / 2);
        const parts = trimmed.includes("|") ? trimmed.split("|").map(p => p.trim()) : trimmed.split("\t").map(p => p.trim());
        const name = parts[0];

        if (level === 0) {
          const result = await createUnit({
            book: selectedBook.id,
            ad: toTitleCaseTr(name),
            sira: unitOrder,
            aktif_mi: true,
          });
          if (result.success && result.data?.id) { currentUnitId = result.data.id; unitCount++; unitOrder++; topicOrder = 1; currentTopicId = null; }
          else throw new Error(`Ünite oluşturulamadı: ${name}`);
        } else if (level === 1) {
          if (!currentUnitId) { setImportError(`"${name}" konusu için üst ünite bulunamadı.`); return; }
          const result = await createTopic({
            unit: currentUnitId,
            ad: toTitleCaseTr(name),
            sira: topicOrder,
            aktif_mi: true,
          });
          if (result.success && result.data?.id) { currentTopicId = result.data.id; topicCount++; topicOrder++; contentOrder = 1; }
          else throw new Error(`Konu oluşturulamadı: ${name}`);
        } else {
          if (!currentTopicId) { setImportError(`"${name}" içeriği için üst konu bulunamadı.`); return; }
          const qCount = parts[2] ? parseInt(parts[2]) || null : null;
          const result = await createContent({
            topic: currentTopicId,
            ad: name,
            content_type: "TEST_SET",
            question_count: qCount,
            sira: contentOrder,
            aktif_mi: true,
          });
          if (result.success) { contentCount++; contentOrder++; }
          else throw new Error(`İçerik oluşturulamadı: ${name}`);
        }
      }
      setImportResult({ units: unitCount, topics: topicCount, contents: contentCount });
      fetchBookStructureData(selectedBook.id);
      showToast(`✅ ${unitCount} ünite, ${topicCount} konu, ${contentCount} içerik eklendi`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "İçe aktarma sırasında hata oluştu");
    } finally { setImportLoading(false); }
  };

  // ═══════ FILTERED BOOKS ═══════
  const normalizedQuery = searchTerm.trim().toLocaleLowerCase("tr");
  const filteredBooks = !normalizedQuery
    ? books
    : books.filter((b) =>
        (b.ad || "").toLocaleLowerCase("tr").includes(normalizedQuery) ||
        (b.kod || "").toLocaleLowerCase("tr").includes(normalizedQuery) ||
        (b.yayinevi || "").toLocaleLowerCase("tr").includes(normalizedQuery) ||
        (b.yazar || "").toLocaleLowerCase("tr").includes(normalizedQuery)
      );

  return {
    // Data
    books, filteredBooks, dersler, sinifSeviyeleri, bookTypes, publishers,
    loading, error, bookDetailError, loadingBookDetail,
    selectedBook, setSelectedBook,
    bookStructure, setBookStructure, loadingStructure,
    // Filters
    searchTerm, setSearchTerm, filterDers, setFilterDers,
    filterSinif, setFilterSinif, filterBookType, setFilterBookType,
    filterYayinYili, setFilterYayinYili, filterPublisher, setFilterPublisher,
    filterIcerikTamamlandi, setFilterIcerikTamamlandi,
    // Expand
    expandedUnits, expandedTopics, toggleUnit, toggleTopic, expandAll, collapseAll,
    // Drawer
    drawerOpen, setDrawerOpen, drawerMode, drawerAction, drawerLoading, drawerError, editingId,
    bookForm, setBookForm, unitForm, setUnitForm, topicForm, setTopicForm, contentForm, setContentForm,
    openBookDrawer, openUnitDrawer, openTopicDrawer, openContentDrawer, handleDrawerSave,
    handleUploadKapak, handleDeleteKapak, setPendingKapakFile,
    // Book type
    bookTypeModalOpen, setBookTypeModalOpen, bookTypeForm, setBookTypeForm, bookTypeLoading,
    resetBookTypeForm, openBookTypeForEdit, saveBookType, deleteBookType: deleteBookTypeHandler,
    // Bulk test
    bulkTestOpen, setBulkTestOpen, bulkTestTopicName, bulkTestForm, setBulkTestForm: updateBulkTestForm,
    bulkTestRows, updateBulkTestRow, applyDefaultQuestionToAll,
    bulkTestPreview, bulkTestPreviewLoading, bulkTestLoading, bulkTestError,
    openBulkTestModal, submitBulkTests,
    // Bulk unit
    bulkUnitOpen, setBulkUnitOpen, bulkUnitRows, setBulkUnitRows, bulkUnitLoading, bulkUnitError, openBulkUnitModal, submitBulkUnits,
    // Bulk topic
    bulkTopicOpen, setBulkTopicOpen, bulkTopicUnitName, bulkTopicRows, setBulkTopicRows, bulkTopicLoading, bulkTopicError, openBulkTopicModal, submitBulkTopics,
    // Import
    importModalOpen, setImportModalOpen, importText, setImportText, importLoading, importError, importResult, handleImportStructure,
    // Duplicate
    duplicateModalOpen, setDuplicateModalOpen, duplicateForm, setDuplicateForm, duplicateLoading, openDuplicateModal, handleDuplicateBook,
    structureDupOpen, setStructureDupOpen, structureDupKind, structureDupSourceName, structureDupHint,
    structureDupForm, setStructureDupForm, structureDupLoading,
    openDuplicateUnitModal, openDuplicateTopicModal, handleStructureDuplicate,
    handleDuplicateContent,
    handleUpdateQuestionCount,
    handleUpdateContentAd,
    handleBulkTransferContents,
    handleBulkDeleteContents,
    handleBulkPrefixNames,
    handleGroupContentsIntoTopic,
    handleMoveTopic,
    // Delete
    handleDeleteBook, handleDeleteUnit, handleDeleteTopic, handleDeleteContent,
    // Reorder
    reorderUnits: reorderUnitsHandler, reorderTopics: reorderTopicsHandler, reorderContents: reorderContentsHandler,
    // Toast & Confirm
    toast,
    confirmDialog,
    confirmLoading,
    closeConfirmDialog,
    executeConfirmDialog,
    // Fetch (for refresh)
    fetchBooks: fetchBooksList, fetchBookStructure: fetchBookStructureData,
  };
}
