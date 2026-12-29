"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { BookOpen, Check, Copy, FolderOpen, Inbox, Package, PenLine, Plus, Search, Send, Trash2, X } from "lucide-react";
import {
  fetchDersler,
  fetchSinifSeviyeleri,
  fetchBooks,
  fetchBookStructure,
  fetchAssignmentPackages,
  fetchAssignmentPackage,
  createAssignmentPackage,
  updateAssignmentPackage,
  deleteAssignmentPackage,
  duplicateAssignmentPackage,
  type AssignmentPackage,
  type AssignmentPackageItem,
} from "@/lib/resources-api";
import "./odev-paketleri.css";
import PortalSelect from "@/components/ui/PortalSelect";

// UI types for content selection from book structure
interface PackageItemUI {
  bookId: number;
  bookName: string;
  contentId: number;
  contentName: string;
  contentType: string;
  topicId: number;
  topicName: string;
  unitId: number;
  unitName: string;
  questionCount: number | null;
  pageStart: number | null;
  pageEnd: number | null;
}

interface Book {
  id: number;
  ad: string;
  kod: string;
  ders_ad: string;
  sinif_seviyesi_ad: string;
  book_type_display: string;
}

interface BookStructure {
  id: number;
  ad: string;
  units: {
    id: number;
    ad: string;
    topics: {
      id: number;
      ad: string;
      contents: {
        id: number;
        ad: string;
        content_type: string;
        content_type_display: string;
        question_count: number | null;
        page_start: number | null;
        page_end: number | null;
      }[];
    }[];
  }[];
}

function itemToApi(item: PackageItemUI, order: number): Omit<AssignmentPackageItem, "id"> {
  return {
    book_id: item.bookId,
    book_name: item.bookName,
    content_id: item.contentId,
    content_name: item.contentName,
    content_type: item.contentType,
    topic_id: item.topicId,
    topic_name: item.topicName,
    unit_id: item.unitId,
    unit_name: item.unitName,
    question_count: item.questionCount,
    page_start: item.pageStart,
    page_end: item.pageEnd,
    order,
  };
}

function itemsToApi(items: AssignmentPackageItem[]): Omit<AssignmentPackageItem, "id">[] {
  return items.map((item, idx) => ({
    book_id: item.book_id,
    book_name: item.book_name,
    content_id: item.content_id,
    content_name: item.content_name,
    content_type: item.content_type,
    topic_id: item.topic_id ?? null,
    topic_name: item.topic_name,
    unit_id: item.unit_id ?? null,
    unit_name: item.unit_name,
    question_count: item.question_count,
    page_start: item.page_start,
    page_end: item.page_end,
    k3_mode: item.k3_mode ?? "",
    k3_target_minutes: item.k3_target_minutes ?? null,
    order: item.order ?? idx,
  }));
}

function packagePayload(
  pkg: Pick<AssignmentPackage, "name" | "description" | "ders_ad" | "sinif_seviyesi">,
  items: AssignmentPackageItem[]
) {
  return {
    name: pkg.name,
    description: pkg.description || "",
    ders_ad: pkg.ders_ad || "",
    sinif_seviyesi: pkg.sinif_seviyesi || "",
    items: itemsToApi(items),
  };
}

const getContentTypeIcon = (type: string) => {
  switch (type) {
    case "TEST_SET": return "📝";
    case "SUBJECT_SECTION": return "📖";
    case "PAGE_RANGE": return "📄";
    case "EXERCISE": return "✏️";
    case "VIDEO": return "🎬";
    default: return "📌";
  }
};

export interface OdevPaketleriPageContentProps {
  /** Ödev Ver sayfasının kökü — admin veya koç arayüzüne göre değişir. */
  verBasePath?: string;
}

export function OdevPaketleriPageContent({ verBasePath = "/admin/odev/ver" }: OdevPaketleriPageContentProps = {}) {
  const [packages, setPackages] = useState<AssignmentPackage[]>([]);
  const [selectedPackage, setSelectedPackage] = useState<AssignmentPackage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAddContentModal, setShowAddContentModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const flash = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 3000); };

  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newDers, setNewDers] = useState("");
  const [newSinif, setNewSinif] = useState("");

  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editDers, setEditDers] = useState("");
  const [editSinif, setEditSinif] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<number | null>(null);
  const [bookStructure, setBookStructure] = useState<BookStructure | null>(null);
  const [selectedContents, setSelectedContents] = useState<PackageItemUI[]>([]);
  const [loadingStructure, setLoadingStructure] = useState(false);

  const [dersler, setDersler] = useState<{ id: number; ad: string }[]>([]);
  const [sinifSeviyeleri, setSinifSeviyeleri] = useState<{ id: number; ad: string }[]>([]);

  const loadPackagesFromApi = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAssignmentPackages();
      if (result.success && result.data) {
        setPackages(result.data);
      } else {
        setError(result.error || "Paketler yüklenemedi");
      }
    } catch {
      setError("Paketler yüklenemedi");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadPackagesFromApi();
    Promise.all([fetchDersler(), fetchSinifSeviyeleri()]).then(([dData, sData]) => {
      if (dData.success && dData.data) setDersler(dData.data);
      if (sData.success && sData.data) setSinifSeviyeleri(sData.data);
    }).catch(() => {});
  }, [loadPackagesFromApi]);

  const selectPackage = async (pkg: AssignmentPackage) => {
    if (pkg.items) {
      setSelectedPackage(pkg);
      return;
    }
    try {
      const result = await fetchAssignmentPackage(pkg.id);
      if (result.success && result.data) {
        setSelectedPackage(result.data);
        setPackages(prev => prev.map(p => p.id === result.data!.id ? { ...p, ...result.data } : p));
      } else {
        flash("❌ Paket detayı yüklenemedi");
      }
    } catch {
      flash("❌ Paket detayı yüklenemedi");
    }
  };

  const fetchBooksList = useCallback(async () => {
    try {
      const result = await fetchBooks();
      if (result.success && result.data) setBooks(result.data as Book[]);
    } catch { /* silent */ }
  }, []);

  const loadBookStructure = async (bookId: number) => {
    setLoadingStructure(true);
    try {
      const result = await fetchBookStructure(bookId);
      if (result.success && result.data) setBookStructure(result.data as BookStructure);
    } catch { /* silent */ }
    setLoadingStructure(false);
  };

  const handleCreate = async () => {
    if (!newName.trim()) return;
    try {
      const result = await createAssignmentPackage({
        name: newName.trim(),
        description: newDesc.trim(),
        ders_ad: newDers,
        sinif_seviyesi: newSinif,
        items: [],
      });
      if (result.success && result.data) {
        setPackages(prev => [result.data!, ...prev]);
        setSelectedPackage(result.data);
        setShowCreateModal(false);
        setNewName(""); setNewDesc(""); setNewDers(""); setNewSinif("");
        flash("✅ Paket oluşturuldu");
      } else {
        flash("❌ Paket oluşturulamadı");
      }
    } catch {
      flash("❌ Paket oluşturulamadı");
    }
  };

  const openEditModal = async (pkg: AssignmentPackage) => {
    // İçerikler (items) yalnızca detay endpoint'inde gelir; kaydederken pakette
    // var olan içerikleri yanlışlıkla silmemek için önce tam veriyi garantile.
    let full = pkg;
    if (!pkg.items) {
      try {
        const result = await fetchAssignmentPackage(pkg.id);
        if (result.success && result.data) {
          full = result.data;
          setPackages(prev => prev.map(p => p.id === full.id ? { ...p, ...full } : p));
        }
      } catch { /* silent — meta alanları için pkg fallback yeterli */ }
    }
    setSelectedPackage(full);
    setEditName(full.name);
    setEditDesc(full.description || "");
    setEditDers(full.ders_ad || "");
    setEditSinif(full.sinif_seviyesi || "");
    setShowEditModal(true);
  };

  const handleUpdateMeta = async () => {
    if (!selectedPackage || !editName.trim()) return;
    setSavingEdit(true);
    try {
      const result = await updateAssignmentPackage(
        selectedPackage.id,
        packagePayload(
          { name: editName.trim(), description: editDesc.trim(), ders_ad: editDers, sinif_seviyesi: editSinif },
          selectedPackage.items || []
        )
      );
      if (result.success && result.data) {
        setSelectedPackage(result.data);
        setPackages(prev => prev.map(p => p.id === result.data!.id ? result.data! : p));
        setShowEditModal(false);
        flash("✅ Paket bilgileri güncellendi");
      } else {
        flash("❌ Güncelleme başarısız");
      }
    } catch {
      flash("❌ Güncelleme başarısız");
    }
    setSavingEdit(false);
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Bu paketi silmek istediğinize emin misiniz?")) return;
    try {
      const result = await deleteAssignmentPackage(id);
      if (result.success) {
        setPackages(prev => prev.filter(p => p.id !== id));
        if (selectedPackage?.id === id) setSelectedPackage(null);
        flash("✅ Paket silindi");
      } else {
        flash("❌ Paket silinemedi");
      }
    } catch {
      flash("❌ Paket silinemedi");
    }
  };

  const handleDuplicate = async (pkg: AssignmentPackage) => {
    try {
      const result = await duplicateAssignmentPackage(pkg.id);
      if (result.success && result.data) {
        setPackages(prev => [result.data!, ...prev]);
        flash("✅ Paket kopyalandı");
      } else {
        flash("❌ Paket kopyalanamadı");
      }
    } catch {
      flash("❌ Paket kopyalanamadı");
    }
  };

  const handleRemoveItem = async (contentId: number) => {
    if (!selectedPackage) return;
    const updatedItems = (selectedPackage.items || []).filter(i => i.content_id !== contentId);
    try {
      const result = await updateAssignmentPackage(
        selectedPackage.id,
        packagePayload(selectedPackage, updatedItems)
      );
      if (result.success && result.data) {
        setSelectedPackage(result.data);
        setPackages(prev => prev.map(p => p.id === result.data!.id ? result.data! : p));
        flash("✅ İçerik paketten çıkarıldı");
      } else {
        flash("❌ Güncelleme başarısız");
      }
    } catch {
      flash("❌ Güncelleme başarısız");
    }
  };

  const handleAddContentsToPackage = async () => {
    if (!selectedPackage || selectedContents.length === 0) return;
    const existingIds = new Set((selectedPackage.items || []).map(i => i.content_id));
    const newItems = selectedContents
      .filter(c => !existingIds.has(c.contentId))
      .map((c, idx) => itemToApi(c, (selectedPackage.items?.length || 0) + idx));
    const mergedItems = [...itemsToApi(selectedPackage.items || []), ...newItems];

    try {
      const result = await updateAssignmentPackage(
        selectedPackage.id,
        packagePayload(selectedPackage, mergedItems as AssignmentPackageItem[])
      );
      if (result.success && result.data) {
        setSelectedPackage(result.data);
        setPackages(prev => prev.map(p => p.id === result.data!.id ? result.data! : p));
        setShowAddContentModal(false);
        setSelectedContents([]);
        setBookStructure(null);
        setSelectedBookId(null);
        flash(`✅ ${newItems.length} içerik pakete eklendi`);
      } else {
        flash("❌ İçerik eklenemedi");
      }
    } catch {
      flash("❌ İçerik eklenemedi");
    }
  };

  const toggleContentSelection = (item: PackageItemUI) => {
    setSelectedContents(prev => {
      const exists = prev.find(c => c.contentId === item.contentId);
      return exists ? prev.filter(c => c.contentId !== item.contentId) : [...prev, item];
    });
  };

  const filteredPackages = packages.filter(p => {
    const q = searchQuery.toLowerCase();
    return !q || p.name.toLowerCase().includes(q) || p.ders_ad.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
  });

  const itemCount = (pkg: AssignmentPackage) => pkg.items?.length ?? pkg.item_count ?? 0;

  return (
    <div className="opk-page" style={{ padding: 0, fontFamily: "'Poppins', sans-serif" }}>
      {toast && (
        <div style={{ position: "fixed", top: 20, left: "50%", transform: "translateX(-50%)", background: "#172b4c", color: "#fff", padding: "10px 24px", borderRadius: 100, fontSize: 13, fontWeight: 600, zIndex: 9999, boxShadow: "0 8px 32px rgba(0,0,0,.25)" }}>
          {toast}
        </div>
      )}

      <div className="opk-hero">
        <div className="opk-hero-left">
          <div className="opk-hero-icon" aria-hidden>
            <Package size={20} strokeWidth={2.1} />
          </div>
          <div className="opk-hero-copy">
            <h1>Ödev Paketleri</h1>
            <p>Hazır ödev şablonları oluşturun, içerik ekleyin ve tek tıkla ödev olarak verin</p>
          </div>
        </div>
        <button type="button" className="opk-btn-primary" onClick={() => setShowCreateModal(true)}>
          <Plus size={15} strokeWidth={2.4} aria-hidden />
          <span>Yeni Paket Oluştur</span>
        </button>
      </div>

      {packages.length > 0 && (
        <div className="opk-search-wrap">
          <Search size={15} strokeWidth={2.2} className="opk-search-icon" aria-hidden />
          <input
            type="text"
            className="opk-search-input"
            placeholder="Paket ara..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="opk-search-clear"
              aria-label="Aramayı temizle"
              onClick={() => setSearchQuery("")}
            >
              <X size={13} strokeWidth={2.2} />
            </button>
          )}
        </div>
      )}

      {loading && (
        <PageLoadingCard label="Ödev paketleri yükleniyor…" />
      )}

      {error && !loading && (
        <div className="opk-error">
          <span>{error}</span>
          <button type="button" className="opk-error-retry" onClick={loadPackagesFromApi}>Tekrar dene</button>
        </div>
      )}

      {!loading && (
        <div className="opk-layout">
          <div className={`opk-list${selectedPackage ? " is-narrow" : ""}`}>
            {filteredPackages.length === 0 ? (
              <div className="opk-empty">
                <div className="opk-empty-icon" aria-hidden>
                  <Package size={24} strokeWidth={1.9} />
                </div>
                <h3>{packages.length === 0 ? "Henüz Paket Yok" : "Eşleşen paket bulunamadı"}</h3>
                <p>
                  {packages.length === 0
                    ? "Sık kullandığınız ödev yapılarını şablon olarak kaydedin ve öğrencilere tek tıkla atayın."
                    : "Arama metnini değiştirip tekrar deneyin."}
                </p>
                {packages.length === 0 && (
                  <button type="button" className="opk-btn-primary" onClick={() => setShowCreateModal(true)}>
                    <Plus size={15} strokeWidth={2.4} aria-hidden />
                    <span>İlk Paketi Oluştur</span>
                  </button>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {filteredPackages.map(pkg => {
                  const isSelected = selectedPackage?.id === pkg.id;
                  return (
                    <div
                      key={pkg.id}
                      onClick={() => selectPackage(pkg)}
                      className={`opk-pkg-card${isSelected ? " is-selected" : ""}`}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="opk-pkg-title">{pkg.name}</div>
                          {pkg.description && <div className="opk-pkg-desc">{pkg.description}</div>}
                        </div>
                        <div className="opk-card-actions">
                          <button type="button" className="opk-icon-btn" onClick={(e) => { e.stopPropagation(); openEditModal(pkg); }} title="Düzenle" aria-label="Düzenle">
                            <PenLine size={13} strokeWidth={2.2} />
                          </button>
                          <button type="button" className="opk-icon-btn" onClick={(e) => { e.stopPropagation(); handleDuplicate(pkg); }} title="Kopyala" aria-label="Kopyala">
                            <Copy size={13} strokeWidth={2.2} />
                          </button>
                          <button type="button" className="opk-icon-btn is-danger" onClick={(e) => { e.stopPropagation(); handleDelete(pkg.id); }} title="Sil" aria-label="Sil">
                            <Trash2 size={13} strokeWidth={2.2} />
                          </button>
                        </div>
                      </div>
                      <div className="opk-card-badges">
                        {pkg.ders_ad && <span className="opk-badge is-blue">{pkg.ders_ad}</span>}
                        {pkg.sinif_seviyesi && <span className="opk-badge">{pkg.sinif_seviyesi}</span>}
                        <span className="opk-card-count">
                          <BookOpen size={12} strokeWidth={2} aria-hidden />
                          <span>{itemCount(pkg)} içerik</span>
                        </span>
                        {pkg.usage_count > 0 && (
                          <span className="opk-card-used">
                            <Check size={12} strokeWidth={2.4} aria-hidden />
                            <span>{pkg.usage_count}x</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {selectedPackage && (
            <div className="opk-detail">
              <div className="opk-detail-head">
                <div style={{ minWidth: 0 }}>
                  <h2>{selectedPackage.name}</h2>
                  {selectedPackage.description && <p>{selectedPackage.description}</p>}
                  <div className="opk-card-badges" style={{ marginTop: 10 }}>
                    {selectedPackage.ders_ad && <span className="opk-badge is-blue">{selectedPackage.ders_ad}</span>}
                    {selectedPackage.sinif_seviyesi && <span className="opk-badge">{selectedPackage.sinif_seviyesi}</span>}
                    <span className="opk-card-count" style={{ marginLeft: 0 }}>
                      <BookOpen size={12} strokeWidth={2} aria-hidden />
                      <span>{itemCount(selectedPackage)} içerik</span>
                    </span>
                  </div>
                </div>
                <button type="button" className="opk-modal-close" onClick={() => setSelectedPackage(null)} aria-label="Kapat">
                  <X size={16} strokeWidth={2.2} />
                </button>
              </div>

              <div className="opk-detail-toolbar">
                <button type="button" className="opk-btn-secondary" onClick={() => openEditModal(selectedPackage)}>
                  <PenLine size={13} strokeWidth={2.2} />
                  <span>Bilgileri Düzenle</span>
                </button>
                <button
                  type="button"
                  className="opk-btn-secondary"
                  onClick={() => { setShowAddContentModal(true); fetchBooksList(); setSelectedContents([]); setBookStructure(null); setSelectedBookId(null); }}
                >
                  <Plus size={14} strokeWidth={2.4} />
                  <span>İçerik Ekle</span>
                </button>
                <Link href={`${verBasePath}?package_id=${selectedPackage.id}`} className="opk-btn-primary" style={{ textDecoration: "none" }}>
                  <Send size={13} strokeWidth={2.2} />
                  <span>Bu Paketten Ödev Ver</span>
                </Link>
                <button type="button" className="opk-btn-danger" onClick={() => handleDelete(selectedPackage.id)} style={{ marginLeft: "auto" }}>
                  <Trash2 size={13} strokeWidth={2.2} />
                  <span>Sil</span>
                </button>
              </div>

              <div className="opk-detail-body">
                <h3 className="opk-detail-section-title">
                  <BookOpen size={14} strokeWidth={2.2} aria-hidden />
                  <span>Paket İçerikleri</span>
                </h3>
                {!selectedPackage.items || selectedPackage.items.length === 0 ? (
                  <div className="opk-detail-empty">
                    <div className="opk-empty-icon" style={{ width: 46, height: 46, marginBottom: 10 }} aria-hidden>
                      <Inbox size={20} strokeWidth={2} />
                    </div>
                    <p>Bu pakete henüz içerik eklenmemiş.</p>
                    <button
                      type="button"
                      className="opk-btn-primary"
                      onClick={() => { setShowAddContentModal(true); fetchBooksList(); setSelectedContents([]); setBookStructure(null); setSelectedBookId(null); }}
                    >
                      <Plus size={14} strokeWidth={2.4} />
                      <span>İçerik Ekle</span>
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {Object.entries(
                      selectedPackage.items.reduce<Record<string, AssignmentPackageItem[]>>((acc, item) => {
                        const key = item.book_name;
                        if (!acc[key]) acc[key] = [];
                        acc[key].push(item);
                        return acc;
                      }, {})
                    ).map(([bookName, items]) => (
                      <div key={bookName} className="opk-book-group">
                        <div className="opk-book-head">
                          <BookOpen size={13} strokeWidth={2.2} aria-hidden />
                          <span>{bookName}</span>
                        </div>
                        {items.map(item => (
                          <div key={item.content_id} className="opk-book-item">
                            <div style={{ minWidth: 0 }}>
                              <div className="opk-tree-item-name">{item.content_name}</div>
                              <div className="opk-tree-item-muted">{item.unit_name} › {item.topic_name}</div>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                              {item.question_count && <span className="opk-tree-item-q">{item.question_count} soru</span>}
                              <button type="button" className="opk-icon-btn is-danger" onClick={() => handleRemoveItem(item.content_id)} title="Çıkar" aria-label="Çıkar">
                                <X size={13} strokeWidth={2.2} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="opk-detail-foot">
                <span>Oluşturulma: {new Date(selectedPackage.created_at).toLocaleDateString("tr-TR")}</span>
                <span>Kullanım: {selectedPackage.usage_count}x</span>
              </div>
            </div>
          )}
        </div>
      )}

      {showCreateModal && (
        <>
          <div className="opk-modal-backdrop" onClick={() => setShowCreateModal(false)} />
          <div className="opk-modal opk-modal-modern" role="dialog" aria-modal="true">
            <div className="opk-modal-head">
              <div className="opk-modal-head-left">
                <span className="opk-modal-icon" aria-hidden>
                  <Package size={18} strokeWidth={2.2} />
                </span>
                <div>
                  <h2>Yeni Ödev Paketi</h2>
                  <p>Şablon bilgilerini girip içerik eklemeye başlayın</p>
                </div>
              </div>
              <button type="button" className="opk-modal-close" onClick={() => setShowCreateModal(false)} aria-label="Kapat">
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
            <div className="opk-modal-body">
              <div className="opk-field">
                <label>Paket Adı *</label>
                <input type="text" className="opk-input" value={newName} onChange={e => setNewName(e.target.value)} placeholder="Örn: Haftalık Matematik Paketi" />
              </div>
              <div className="opk-field">
                <label>Açıklama</label>
                <textarea className="opk-input opk-textarea" value={newDesc} onChange={e => setNewDesc(e.target.value)} placeholder="Paket hakkında kısa açıklama..." />
              </div>
              <div className="opk-field-row">
                <div className="opk-field">
                  <label>Ders</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="Ders"
                    value={newDers}
                    onChange={(val) => setNewDers(val)}
                    placeholder="Seçiniz"
                    options={[
                      { value: '', label: 'Seçiniz' },
                      ...dersler.map((d) => ({ value: d.ad, label: d.ad })),
                    ]}
                  />
                </div>
                <div className="opk-field">
                  <label>Sınıf</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="Sınıf"
                    value={newSinif}
                    onChange={(val) => setNewSinif(val)}
                    placeholder="Seçiniz"
                    options={[
                      { value: '', label: 'Seçiniz' },
                      ...sinifSeviyeleri.map((s) => ({ value: s.ad, label: s.ad })),
                    ]}
                  />
                </div>
              </div>
            </div>
            <div className="opk-modal-foot">
              <button type="button" className="opk-btn-secondary" onClick={() => setShowCreateModal(false)}>İptal</button>
              <button type="button" className="opk-btn-primary" onClick={handleCreate} disabled={!newName.trim()}>Oluştur</button>
            </div>
          </div>
        </>
      )}

      {showEditModal && selectedPackage && (
        <>
          <div className="opk-modal-backdrop" onClick={() => setShowEditModal(false)} />
          <div className="opk-modal opk-modal-modern" role="dialog" aria-modal="true">
            <div className="opk-modal-head">
              <div className="opk-modal-head-left">
                <span className="opk-modal-icon" aria-hidden>
                  <PenLine size={18} strokeWidth={2.2} />
                </span>
                <div>
                  <h2>Paket Bilgilerini Düzenle</h2>
                  <p>Paket adı, açıklama veya ders/sınıf bilgisini güncelleyin</p>
                </div>
              </div>
              <button type="button" className="opk-modal-close" onClick={() => setShowEditModal(false)} aria-label="Kapat">
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
            <div className="opk-modal-body">
              <div className="opk-field">
                <label>Paket Adı *</label>
                <input type="text" className="opk-input" value={editName} onChange={e => setEditName(e.target.value)} placeholder="Örn: Haftalık Matematik Paketi" />
              </div>
              <div className="opk-field">
                <label>Açıklama</label>
                <textarea className="opk-input opk-textarea" value={editDesc} onChange={e => setEditDesc(e.target.value)} placeholder="Paket hakkında kısa açıklama..." />
              </div>
              <div className="opk-field-row">
                <div className="opk-field">
                  <label>Ders</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="Ders"
                    value={editDers}
                    onChange={(val) => setEditDers(val)}
                    placeholder="Seçiniz"
                    options={[
                      { value: '', label: 'Seçiniz' },
                      ...dersler.map((d) => ({ value: d.ad, label: d.ad })),
                    ]}
                  />
                </div>
                <div className="opk-field">
                  <label>Sınıf</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="Sınıf"
                    value={editSinif}
                    onChange={(val) => setEditSinif(val)}
                    placeholder="Seçiniz"
                    options={[
                      { value: '', label: 'Seçiniz' },
                      ...sinifSeviyeleri.map((s) => ({ value: s.ad, label: s.ad })),
                    ]}
                  />
                </div>
              </div>
            </div>
            <div className="opk-modal-foot">
              <button type="button" className="opk-btn-secondary" onClick={() => setShowEditModal(false)}>İptal</button>
              <button type="button" className="opk-btn-primary" onClick={handleUpdateMeta} disabled={!editName.trim() || savingEdit}>
                {savingEdit ? "Kaydediliyor…" : "Kaydet"}
              </button>
            </div>
          </div>
        </>
      )}

      {showAddContentModal && (
        <>
          <div className="opk-modal-backdrop" onClick={() => setShowAddContentModal(false)} />
          <div className="opk-modal opk-modal--wide opk-modal-modern" role="dialog" aria-modal="true">
            <div className="opk-modal-head">
              <div className="opk-modal-head-left">
                <span className="opk-modal-icon" aria-hidden>
                  <BookOpen size={18} strokeWidth={2.2} />
                </span>
                <div>
                  <h2>İçerik Ekle</h2>
                  <p>Kitap seçerek test veya sayfaları pakete ekleyin</p>
                </div>
              </div>
              <button type="button" className="opk-modal-close" onClick={() => setShowAddContentModal(false)} aria-label="Kapat">
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>

            <div className="opk-modal-body">
              <div className="opk-field">
                <label>Kitap Seçin</label>
                <PortalSelect
                  fullWidth
                  ariaLabel="Kitap Seçin"
                  value={selectedBookId ? String(selectedBookId) : ''}
                  onChange={(val) => {
                    const id = Number(val);
                    setSelectedBookId(id);
                    if (id) loadBookStructure(id);
                    else setBookStructure(null);
                  }}
                  placeholder="Kitap seçiniz…"
                  options={[
                    { value: '', label: 'Kitap seçiniz…' },
                    ...books.map((b) => ({
                      value: String(b.id),
                      label: `${b.ad} (${b.ders_ad} - ${b.sinif_seviyesi_ad})`,
                    })),
                  ]}
                />
              </div>

              {loadingStructure ? (
                <PageLoadingCard variant="inline" label="Kitap yapısı yükleniyor…" />
              ) : bookStructure && (
                <div className="opk-tree">
                  {bookStructure.units.map(unit => (
                    <div key={unit.id}>
                      <div className="opk-tree-unit">
                        <FolderOpen size={14} strokeWidth={2} aria-hidden />
                        <span>{unit.ad}</span>
                      </div>
                      {unit.topics.map(topic => (
                        <div key={topic.id}>
                          <div className="opk-tree-topic">{topic.ad}</div>
                          {topic.contents.map(content => {
                            const isSelected = selectedContents.some(c => c.contentId === content.id);
                            const alreadyInPackage = selectedPackage?.items?.some(i => i.content_id === content.id);
                            return (
                              <div
                                key={content.id}
                                className={`opk-tree-item${isSelected ? " is-selected" : ""}${alreadyInPackage ? " is-disabled" : ""}`}
                                onClick={() => {
                                  if (alreadyInPackage) return;
                                  toggleContentSelection({
                                    bookId: bookStructure.id,
                                    bookName: bookStructure.ad,
                                    contentId: content.id,
                                    contentName: content.ad,
                                    contentType: content.content_type,
                                    topicId: topic.id,
                                    topicName: topic.ad,
                                    unitId: unit.id,
                                    unitName: unit.ad,
                                    questionCount: content.question_count,
                                    pageStart: content.page_start,
                                    pageEnd: content.page_end,
                                  });
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                                  <span className={`opk-check${isSelected ? " is-checked" : ""}`}>
                                    {isSelected && <Check size={12} strokeWidth={2.8} />}
                                  </span>
                                  <span className="opk-tree-item-name">{content.ad}</span>
                                </div>
                                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                                  {content.question_count && <span className="opk-tree-item-q">{content.question_count} soru</span>}
                                  {alreadyInPackage && <span className="opk-tree-item-muted">Ekli</span>}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {selectedContents.length > 0 && (
                <div className="opk-selected-pill">
                  <Check size={14} strokeWidth={2.4} />
                  <span>{selectedContents.length} içerik seçildi</span>
                </div>
              )}
            </div>

            <div className="opk-modal-foot">
              <button type="button" className="opk-btn-secondary" onClick={() => setShowAddContentModal(false)}>İptal</button>
              <button
                type="button"
                className="opk-btn-primary"
                onClick={handleAddContentsToPackage}
                disabled={selectedContents.length === 0}
              >
                <Plus size={14} strokeWidth={2.4} />
                <span>{selectedContents.length} İçerik Ekle</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
