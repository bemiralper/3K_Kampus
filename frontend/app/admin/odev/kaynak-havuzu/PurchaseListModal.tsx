"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  fetchAvailableResources,
  fetchDersler,
  createPurchaseListFromLibrary,
  type AvailableResource,
  type Ders,
} from "@/lib/resources-api";
import { BookCover } from "@/components/resources/BookCover";
import { BookContentCompleteBadge } from "@/components/resources/BookContentCompleteBadge";

type ListType = "PURCHASE" | "INSTITUTION";

const DEFAULT_LIST_TITLE = "3K Kampüs Öğrenci Kitap Seti";
const DEFAULT_SOURCE_NOTE = "Çağrı Kitap Kırtasiye";

interface PurchaseListModalProps {
  open: boolean;
  listType: ListType;
  studentId: string;
  onClose: () => void;
  onCreated: (listId: number) => void;
}

function formatDifficulty(r: AvailableResource): string | null {
  if (r.zorluk_display) return r.zorluk_display;
  if (r.zorluk_min != null && r.zorluk_max != null) return `${r.zorluk_min}-${r.zorluk_max}`;
  if (r.zorluk_min != null) return `${r.zorluk_min}+`;
  if (r.zorluk_max != null) return `1-${r.zorluk_max}`;
  return null;
}

function difficultyStyle(label: string | null): { bg: string; color: string } {
  if (!label) return { bg: "#f1f5f9", color: "#64748b" };
  const n = parseInt(label, 10);
  if (n >= 8) return { bg: "#fee2e2", color: "#b91c1c" };
  if (n >= 5) return { bg: "#fef3c7", color: "#b45309" };
  return { bg: "#dcfce7", color: "#15803d" };
}

export default function PurchaseListModal({
  open,
  listType,
  studentId,
  onClose,
  onCreated,
}: PurchaseListModalProps) {
  const isPurchase = listType === "PURCHASE";

  const [title, setTitle] = useState(DEFAULT_LIST_TITLE);
  const [stationeryName, setStationeryName] = useState("");
  const [stationeryAddress, setStationeryAddress] = useState("");
  const [defaultSource, setDefaultSource] = useState(DEFAULT_SOURCE_NOTE);
  const [notes, setNotes] = useState("");
  const [dersler, setDersler] = useState<Ders[]>([]);
  const [activeDersId, setActiveDersId] = useState<number | null>(null);
  const [booksByDers, setBooksByDers] = useState<Record<number, AvailableResource[]>>({});
  const [booksLoading, setBooksLoading] = useState(false);
  const [dersLoading, setDersLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [selectedMap, setSelectedMap] = useState<Record<number, AvailableResource>>({});
  const [sourceNotes, setSourceNotes] = useState<Record<number, string>>({});
  const [dersSearch, setDersSearch] = useState("");
  const [bookSearch, setBookSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedPanelOpen, setSelectedPanelOpen] = useState(true);
  const loadedDersRef = useRef<Set<number>>(new Set());

  const selectedIds = useMemo(() => Object.keys(selectedMap).map(Number), [selectedMap]);
  const selectedCount = selectedIds.length;

  const selectedByDers = useMemo(() => {
    const counts: Record<number, number> = {};
    Object.values(selectedMap).forEach(book => {
      counts[book.ders_id] = (counts[book.ders_id] || 0) + 1;
    });
    return counts;
  }, [selectedMap]);

  const loadDersler = useCallback(async () => {
    setDersLoading(true);
    try {
      const result = await fetchDersler();
      if (result.success && result.data) {
        setDersler(result.data);
      }
    } catch {
      setError("Ders listesi yüklenemedi");
    }
    setDersLoading(false);
  }, []);

  const loadBooksForDers = useCallback(async (dersId: number) => {
    if (loadedDersRef.current.has(dersId)) return;
    loadedDersRef.current.add(dersId);
    setBooksLoading(true);
    setError("");
    try {
      const result = await fetchAvailableResources({
        lesson_ids: dersId,
        student_ids: parseInt(studentId),
        exclude_assigned: false,
        acquisition_info: true,
      });
      if (result.success && result.data) {
        setBooksByDers(prev => ({ ...prev, [dersId]: result.data! }));
      } else {
        setBooksByDers(prev => ({ ...prev, [dersId]: [] }));
      }
    } catch {
      setError("Kitaplar yüklenemedi");
      setBooksByDers(prev => ({ ...prev, [dersId]: [] }));
    }
    setBooksLoading(false);
  }, [studentId]);

  useEffect(() => {
    if (open) {
      setTitle(DEFAULT_LIST_TITLE);
      setDefaultSource(DEFAULT_SOURCE_NOTE);
      setStationeryName("");
      setStationeryAddress("");
      setNotes("");
      setSelectedMap({});
      setSourceNotes({});
      setBooksByDers({});
      loadedDersRef.current = new Set();
      setActiveDersId(null);
      setDersSearch("");
      setBookSearch("");
      setSettingsOpen(false);
      setSelectedPanelOpen(true);
      setError("");
      loadDersler();
    }
  }, [open, loadDersler]);

  useEffect(() => {
    if (activeDersId != null) {
      loadBooksForDers(activeDersId);
    }
  }, [activeDersId, loadBooksForDers]);

  const filteredDersler = dersler.filter(d =>
    !dersSearch.trim() || d.ad.toLowerCase().includes(dersSearch.toLowerCase())
  );

  const activeBooks = activeDersId != null ? booksByDers[activeDersId] || [] : [];
  const filteredBooks = activeBooks.filter(b => {
    if (!bookSearch.trim()) return true;
    const q = bookSearch.toLowerCase();
    return `${b.ad} ${b.yayinevi} ${b.book_type}`.toLowerCase().includes(q);
  });

  const booksToPick = useMemo(
    () => filteredBooks.filter(b => !b.hidden && b.selectable !== false),
    [filteredBooks],
  );
  const booksBlocked = useMemo(
    () => filteredBooks.filter(b => !b.hidden && b.selectable === false),
    [filteredBooks],
  );
  const hiddenBookCount = useMemo(
    () => filteredBooks.filter(b => b.hidden).length,
    [filteredBooks],
  );

  const activeDers = dersler.find(d => d.id === activeDersId);

  const toggleBook = (book: AvailableResource) => {
    if (book.hidden || book.selectable === false) return;
    setSelectedMap(prev => {
      const next = { ...prev };
      if (next[book.id]) delete next[book.id];
      else next[book.id] = book;
      return next;
    });
  };

  const removeSelected = (id: number) => {
    setSelectedMap(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleSave = async () => {
    if (selectedCount === 0) return;
    setSaving(true);
    setError("");
    try {
      const result = await createPurchaseListFromLibrary({
        student_id: parseInt(studentId),
        list_type: listType,
        title,
        notes,
        stationery_name: stationeryName,
        stationery_address: stationeryAddress,
        default_source_note: defaultSource,
        items: selectedIds.map(id => ({
          resource_book_id: id,
          quantity: 1,
          source_note: sourceNotes[id] || "",
        })),
      });
      if (result.success && result.data?.id) {
        onCreated(result.data.id);
        onClose();
      } else {
        setError(typeof result.error === "string" ? result.error : "Liste oluşturulamadı");
      }
    } catch {
      setError("Liste oluşturulamadı");
    }
    setSaving(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="kh-pl-shell"
      role="dialog"
      aria-modal="true"
      aria-label={isPurchase ? "Kırtasiye Listesi" : "Kurum Kaynak Listesi"}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="kh-pl-dialog">
        {/* Header */}
        <div className="kh-pl-head">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span className="kh-pl-head-icon" aria-hidden>
                {isPurchase ? <ShoppingBag size={18} /> : <Building2 size={18} />}
              </span>
              <div>
                <h3>{isPurchase ? "Kırtasiye Listesi" : "Kurum Kaynak Listesi"}</h3>
                <p>Ders seçin, kitapları işaretleyin, başka derse geçip seçmeye devam edin.</p>
              </div>
            </div>
            <button type="button" className="kh-pl-close" onClick={onClose} aria-label="Kapat">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Liste ayarları (katlanır) */}
        <div className="kh-pl-settings">
          <button
            type="button"
            className="kh-pl-settings-toggle"
            onClick={() => setSettingsOpen(v => !v)}
          >
            <SlidersHorizontal size={13} />
            <span>Liste ayarları</span>
            <span className="kh-pl-settings-hint">(ad, kırtasiye, not)</span>
            <span className="kh-pl-settings-chev">
              {settingsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
          </button>
          {settingsOpen && (
            <div style={{ padding: "12px 22px 16px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Liste adı</label>
                <input value={title} onChange={e => setTitle(e.target.value)} style={{ width: "100%", marginTop: 4, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }} />
              </div>
              {isPurchase ? (
                <>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Kırtasiye</label>
                    <input value={stationeryName} onChange={e => setStationeryName(e.target.value)} placeholder="Çağrı Kitap" style={{ width: "100%", marginTop: 4, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }} />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Temin yeri</label>
                    <input value={defaultSource} onChange={e => setDefaultSource(e.target.value)} placeholder="Çağrı Kitap Kırtasiye" style={{ width: "100%", marginTop: 4, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }} />
                  </div>
                  <div style={{ gridColumn: "1 / -1" }}>
                    <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Adres</label>
                    <input value={stationeryAddress} onChange={e => setStationeryAddress(e.target.value)} style={{ width: "100%", marginTop: 4, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }} />
                  </div>
                </>
              ) : (
                <div style={{ gridColumn: "1 / -1" }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Varsayılan temin yeri</label>
                  <input value={defaultSource} onChange={e => setDefaultSource(e.target.value)} style={{ width: "100%", marginTop: 4, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }} />
                </div>
              )}
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Not</label>
                <input value={notes} onChange={e => setNotes(e.target.value)} style={{ width: "100%", marginTop: 4, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }} />
              </div>
            </div>
          )}
        </div>

        {/* Ders + kitap alanı */}
        <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* Sol: dersler */}
          <div className="kh-pl-sidebar">
            <div style={{ padding: "12px 12px 8px" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#64748b", marginBottom: 8 }}>DERSLER</div>
              <input
                value={dersSearch}
                onChange={e => setDersSearch(e.target.value)}
                placeholder="Ders ara..."
                style={{ width: "100%", padding: "7px 10px", border: "1px solid #e2e8f0", borderRadius: 6, fontSize: 12 }}
              />
            </div>
            <div style={{ flex: 1, overflowY: "auto", padding: "0 8px 12px" }}>
              {dersLoading ? (
                <div style={{ padding: 16, fontSize: 12, color: "#94a3b8", textAlign: "center" }}>Yükleniyor…</div>
              ) : filteredDersler.length === 0 ? (
                <div style={{ padding: 16, fontSize: 12, color: "#94a3b8", textAlign: "center" }}>Ders yok</div>
              ) : (
                filteredDersler.map(ders => {
                  const picked = selectedByDers[ders.id] || 0;
                  const loaded = booksByDers[ders.id];
                  const isActive = activeDersId === ders.id;
                  return (
                    <button
                      key={ders.id}
                      type="button"
                      className={`kh-pl-lesson${isActive ? " is-active" : ""}`}
                      onClick={() => { setActiveDersId(ders.id); setBookSearch(""); }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ders.ad}</span>
                        {picked > 0 && (
                          <span style={{
                            background: "#1F3C88", color: "white", fontSize: 10, fontWeight: 700,
                            padding: "2px 6px", borderRadius: 999, flexShrink: 0,
                          }}>{picked}</span>
                        )}
                      </div>
                      {loaded && (
                        <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 4 }}>
                          {loaded.filter(b => !b.hidden && b.selectable !== false).length} seçilebilir
                          {(selectedByDers[ders.id] || 0) > 0 ? ` · ${selectedByDers[ders.id]} seçili` : ""}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Sağ: seçili dersin kitapları */}
          <div className="kh-pl-main">
            {activeDersId == null ? (
              <div className="kh-pl-empty">
                <div className="kh-pl-empty-icon" aria-hidden>
                  <BookOpen size={22} strokeWidth={1.7} />
                </div>
                <div className="kh-pl-empty-title">Bir ders seçin</div>
                <div className="kh-pl-empty-sub">
                  Soldaki listeden bir ders seçtiğinizde uygun kitaplar burada listelenir.
                </div>
              </div>
            ) : (
              <>
                <div className="kh-pl-main-head">
                  <div className="kh-pl-main-title">{activeDers?.ad}</div>
                  <div className="kh-pl-search-wrap">
                    <Search size={14} className="kh-pl-search-icon" aria-hidden />
                    <input
                      className="kh-pl-search-input"
                      value={bookSearch}
                      onChange={e => setBookSearch(e.target.value)}
                      placeholder="Bu derste kitap ara..."
                    />
                  </div>
                </div>
                <div className="kh-pl-book-scroll">
                  {error && <div className="kh-pl-error">{error}</div>}
                  {booksLoading && !booksByDers[activeDersId] ? (
                    <div className="kh-pl-state">Kitaplar yükleniyor…</div>
                  ) : booksToPick.length === 0 && booksBlocked.length === 0 ? (
                    <div className="kh-pl-state">
                      {hiddenBookCount > 0
                        ? "Bu dersteki kitapların tamamı zaten alınmış."
                        : "Bu derste uygun kitap bulunamadı."}
                    </div>
                  ) : (
                    <div className="kh-pl-book-list">
                      {booksToPick.map(book => {
                        const diff = formatDifficulty(book);
                        const diffStyle = difficultyStyle(diff);
                        const checked = !!selectedMap[book.id];
                        return (
                          <div key={book.id} className={`kh-pl-book${checked ? " is-checked" : ""}`}>
                            <label className="kh-pl-book-label">
                              <input type="checkbox" checked={checked} onChange={() => toggleBook(book)} />
                              <BookCover src={book.kapak_url} alt={book.ad} size="sm" zoomable={false} />
                              <div className="kh-pl-book-body">
                                <div className="kh-pl-book-top">
                                  <span className="kh-pl-book-title">{book.ad}</span>
                                  {diff && (
                                    <span
                                      className="kh-pl-diff"
                                      style={{ background: diffStyle.bg, color: diffStyle.color }}
                                    >
                                      {diff}
                                    </span>
                                  )}
                                </div>
                                <div className="kh-pl-book-meta">
                                  <span>
                                    {book.book_type}{book.yayinevi ? ` · ${book.yayinevi}` : ""}{book.yayin_yili ? ` · ${book.yayin_yili}` : ""}
                                  </span>
                                  {book.icerik_tamamlandi_mi && <BookContentCompleteBadge style={{ fontSize: 10 }} />}
                                </div>
                                {checked && !isPurchase && (
                                  <input
                                    className="kh-pl-note-input"
                                    value={sourceNotes[book.id] || ""}
                                    onChange={e => setSourceNotes(prev => ({ ...prev, [book.id]: e.target.value }))}
                                    placeholder={defaultSource || "Temin yeri (opsiyonel)"}
                                    onClick={e => e.stopPropagation()}
                                  />
                                )}
                              </div>
                            </label>
                          </div>
                        );
                      })}

                      {booksBlocked.length > 0 && (
                        <>
                          <div className="kh-pl-section-label">Listede / eklenemez</div>
                          {booksBlocked.map(book => {
                            const diff = formatDifficulty(book);
                            return (
                              <div key={book.id} className="kh-pl-book is-blocked">
                                <div className="kh-pl-book-label">
                                  <input type="checkbox" checked disabled />
                                  <BookCover src={book.kapak_url} alt={book.ad} size="sm" zoomable={false} />
                                  <div className="kh-pl-book-body">
                                    <div className="kh-pl-book-top">
                                      <span className="kh-pl-book-title is-muted">{book.ad}</span>
                                      <span className="kh-pill is-muted">
                                        {book.acquisition_label || "Listede"}
                                      </span>
                                    </div>
                                    <div className="kh-pl-book-meta">
                                      {book.book_type}{diff ? ` · Zorluk ${diff}` : ""}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </>
                      )}

                      {hiddenBookCount > 0 && (
                        <p className="kh-pl-hidden-note">
                          {hiddenBookCount} kitap daha önce alındığı için gösterilmiyor.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Seçilen kitaplar özeti */}
        {selectedCount > 0 && (
          <div className="kh-pl-selected">
            <button
              type="button"
              className="kh-pl-selected-toggle"
              onClick={() => setSelectedPanelOpen(v => !v)}
            >
              {selectedPanelOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>Listeye eklenecek kitaplar ({selectedCount})</span>
            </button>
            {selectedPanelOpen && (
              <div className="kh-pl-chip-row">
                {Object.values(selectedMap).map(book => (
                  <span key={book.id} className="kh-pl-chip">
                    <span className="kh-pl-chip-text">
                      {book.ders_ad}: {book.ad}
                    </span>
                    <button
                      type="button"
                      className="kh-pl-chip-x"
                      onClick={() => removeSelected(book.id)}
                      aria-label="Kaldır"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="kh-pl-foot">
          <span className="kh-pl-foot-note">
            {selectedCount === 0 ? "Henüz kitap seçilmedi" : `${selectedCount} kitap listeye eklenecek`}
          </span>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="kh-pl-cancel" onClick={onClose}>İptal</button>
            <button
              type="button"
              className="kh-pl-save"
              onClick={handleSave}
              disabled={selectedCount === 0 || saving}
            >
              {saving ? "Oluşturuluyor…" : `Listeyi Oluştur (${selectedCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export { formatDifficulty, difficultyStyle };
