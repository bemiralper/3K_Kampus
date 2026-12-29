"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ListChecks, RefreshCw, Sparkles } from "lucide-react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import {
  confirmPublisherMatch,
  fetchBooks,
  fetchPublisherMatchSuggestions,
  fetchPublishers,
  manualBulkPublisherMatch,
  type PublisherMatchItem,
  type ResourceBook,
  type ResourcePublisher,
} from "@/lib/resources-api";
import { notifyResourcesChanged } from "@/lib/resources-events";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import SortableTable from "./SortableTable";

function unwrapList<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as any).results)) {
    return (data as any).results;
  }
  return [];
}

export default function EslestirmePanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [tab, setTab] = useState<"oneri" | "manuel">("oneri");
  const [items, setItems] = useState<PublisherMatchItem[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publishers, setPublishers] = useState<ResourcePublisher[]>([]);
  const [emptyBooks, setEmptyBooks] = useState<ResourceBook[]>([]);
  const [manualPub, setManualPub] = useState<number | "">("");
  const [manualSelected, setManualSelected] = useState<Set<number>>(new Set());

  const loadSuggestions = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchPublisherMatchSuggestions();
    if (!res.success) {
      setError(res.error || "Öneriler yüklenemedi");
      setItems([]);
      setLoading(false);
      return;
    }
    const payload = res.data as { items?: PublisherMatchItem[] } | undefined;
    setItems(payload?.items || []);
    setSelected(new Set());
    setLoading(false);
  }, []);

  const loadManual = useCallback(async () => {
    const [pubs, books] = await Promise.all([
      fetchPublishers({ aktif: "true" }),
      fetchBooks({ publisher: "empty" }),
    ]);
    if (!pubs.success) {
      setError(pubs.error || "Yayınevleri yüklenemedi");
    }
    if (!books.success) {
      setError(books.error || "Kitaplar yüklenemedi");
    }
    setPublishers(unwrapList(pubs.data));
    setEmptyBooks(unwrapList(books.data));
  }, []);

  useEffect(() => {
    loadSuggestions();
    loadManual();
  }, [loadSuggestions, loadManual, refreshKey]);

  const withSuggestion = useMemo(
    () => items.filter((i) => i.publisher_id),
    [items],
  );

  const toggle = (bookId: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const selectAllSuggested = () => {
    setSelected(new Set(withSuggestion.map((i) => i.book_id)));
  };

  const confirmSelected = async () => {
    const payload = items
      .filter((i) => selected.has(i.book_id) && i.publisher_id)
      .map((i) => ({ book_id: i.book_id, publisher_id: i.publisher_id as number }));
    if (!payload.length) {
      setError("Önce önerisi olan kitaplardan seçin");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await confirmPublisherMatch({ items: payload });
    setBusy(false);
    if (!res.success) {
      setError(res.error || "Eşleştirme başarısız");
      return;
    }
    setMessage(res.message || `${res.data?.updated || 0} kitap eşleştirildi`);
    notifyResourcesChanged({ type: "publisher-match" });
    await loadSuggestions();
    await loadManual();
  };

  const confirmOne = async (item: PublisherMatchItem) => {
    if (!item.publisher_id) return;
    setBusy(true);
    setError(null);
    const res = await confirmPublisherMatch({
      items: [{ book_id: item.book_id, publisher_id: item.publisher_id }],
    });
    setBusy(false);
    if (!res.success) {
      setError(res.error || "Eşleştirme başarısız");
      return;
    }
    setMessage(res.message || "Kitap eşleştirildi");
    notifyResourcesChanged({ type: "publisher-match" });
    await loadSuggestions();
    await loadManual();
  };

  const runManual = async () => {
    if (!manualPub || !manualSelected.size) {
      setError("Yayınevi ve en az bir kitap seçin");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await manualBulkPublisherMatch({
      book_ids: Array.from(manualSelected),
      publisher_id: Number(manualPub),
    });
    setBusy(false);
    if (!res.success) {
      setError(res.error || "Manuel eşleştirme başarısız");
      return;
    }
    setMessage(res.message || `${res.data?.updated || 0} kitap eşleştirildi`);
    setManualSelected(new Set());
    notifyResourcesChanged({ type: "publisher-match" });
    await loadSuggestions();
    await loadManual();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="ka-subtabs-bar">
        <div className="ka-subtabs-scroll" role="tablist" aria-label="Eşleştirme modları">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "oneri"}
            className={`ka-subtab${tab === "oneri" ? " is-active" : ""}`}
            onClick={() => setTab("oneri")}
          >
            <Sparkles size={14} aria-hidden />
            <span>Öneriler ({withSuggestion.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "manuel"}
            className={`ka-subtab${tab === "manuel" ? " is-active" : ""}`}
            onClick={() => setTab("manuel")}
          >
            <ListChecks size={14} aria-hidden />
            <span>Manuel Toplu ({emptyBooks.length})</span>
          </button>
        </div>
      </div>

      {message && (
        <div className="ka-alert-success" role="status">
          {message}
        </div>
      )}
      {error && (
        <div className="ka-alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {tab === "oneri" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="ka-toolbar-card">
            <button type="button" className="ka-pill-btn" onClick={selectAllSuggested} disabled={busy}>
              Önerilenleri seç
            </button>
            <button
              type="button"
              className="ka-pill-btn is-primary"
              disabled={!selected.size || busy}
              onClick={confirmSelected}
            >
              <CheckCircle2 size={14} aria-hidden />
              <span>Seçilenleri eşleştir ({selected.size})</span>
            </button>
            <button type="button" className="ka-pill-btn" onClick={loadSuggestions} disabled={busy}>
              <RefreshCw size={14} aria-hidden />
              <span>Yenile</span>
            </button>
          </div>
          {loading ? (
            <PageLoadingCard label="Eşleştirmeler yükleniyor…" />
          ) : (
            <div className="ka-card ka-card-flush">
            <SortableTable
              rows={items}
              rowKey={(r) => r.book_id}
              columns={[
                {
                  key: "book_id",
                  label: "",
                  type: "number",
                  render: (item) => (
                    <input
                      type="checkbox"
                      aria-label={`${item.book_ad} seç`}
                      disabled={!item.publisher_id || busy}
                      checked={selected.has(item.book_id)}
                      onChange={() => toggle(item.book_id)}
                    />
                  ),
                },
                { key: "book_ad", label: "Kitap", type: "text" },
                {
                  key: "publisher_ad",
                  label: "Algılanan Yayınevi",
                  type: "text",
                  render: (item) => item.publisher_ad || "—",
                },
                {
                  key: "confidence_percent",
                  label: "Güven",
                  type: "number",
                  render: (item) =>
                    item.publisher_id ? (
                      <span className={`ka-badge ${item.confidence_percent >= 80 ? "is-good" : item.confidence_percent >= 65 ? "is-primary" : "is-warn"}`}>
                        %{item.confidence_percent}
                      </span>
                    ) : (
                      <span className="ka-muted">—</span>
                    ),
                },
                {
                  key: "matched_key",
                  label: "İşlem",
                  sortable: false,
                  type: "text",
                  render: (item) =>
                    item.publisher_id ? (
                      <button
                        type="button"
                        className="ka-pill-btn is-sm"
                        disabled={busy}
                        onClick={() => confirmOne(item)}
                      >
                        Onayla
                      </button>
                    ) : (
                      <span className="ka-muted">Öneri yok</span>
                    ),
                },
              ]}
              emptyLabel="Yayınevi boş kitap bulunamadı."
            />
            </div>
          )}
        </div>
      )}

      {tab === "manuel" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="ka-toolbar-card">
            <div style={{ minWidth: 220 }}>
              <AuraSelect
                size="sm"
                ariaLabel="Yayınevi seç"
                value={manualPub ? String(manualPub) : ""}
                placeholder="Yayınevi seç…"
                options={[
                  { value: "", label: "Yayınevi seç…" },
                  ...publishers.map((p) => ({ value: String(p.id), label: p.ad })),
                ]}
                onChange={(val) => setManualPub(val ? Number(val) : "")}
              />
            </div>
            <button
              type="button"
              className="ka-pill-btn is-primary"
              disabled={!manualPub || !manualSelected.size || busy}
              onClick={runManual}
            >
              <CheckCircle2 size={14} aria-hidden />
              <span>Seçilen {manualSelected.size} kitabı eşleştir</span>
            </button>
          </div>
          {!publishers.length && (
            <div className="ka-note">
              Aktif yayınevi yok. Önce <strong>Yayınevleri</strong> sekmesinden ekleyin.
            </div>
          )}
          <div className="ka-card ka-card-flush">
          <SortableTable
            rows={emptyBooks}
            rowKey={(b) => b.id}
            columns={[
              {
                key: "id",
                label: "",
                type: "number",
                render: (b) => (
                  <input
                    type="checkbox"
                    aria-label={`${b.ad} seç`}
                    disabled={busy}
                    checked={manualSelected.has(b.id)}
                    onChange={() => {
                      setManualSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(b.id)) next.delete(b.id);
                        else next.add(b.id);
                        return next;
                      });
                    }}
                  />
                ),
              },
              { key: "ad", label: "Kitap", type: "text" },
              { key: "ders_ad", label: "Ders", type: "text" },
            ]}
            emptyLabel="Yayınevi boş kitap yok."
          />
          </div>
        </div>
      )}
    </div>
  );
}
