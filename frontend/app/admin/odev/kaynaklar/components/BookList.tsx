// ========== Book List Panel ==========
"use client";
import React, { useEffect, useState } from "react";
import { BookOpen, ChevronLeft, ChevronRight, User } from "lucide-react";
import { BookCover } from "@/components/resources/BookCover";
import { BookContentCompleteBadge } from "@/components/resources/BookContentCompleteBadge";
import type { ResourceBook } from "../types";
import { BookListSkeleton } from "./Skeletons";

interface BookListProps {
  filteredBooks: ResourceBook[];
  selectedBook: ResourceBook | null;
  loading: boolean;
  onSelectBook: (book: ResourceBook) => void;
  getBookTypeBadgeClass: (renk?: string) => string;
}

const PAGE_SIZE = 30;

export function BookList({ filteredBooks, selectedBook, loading, onSelectBook, getBookTypeBadgeClass }: BookListProps) {
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [filteredBooks]);

  const totalPages = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedBooks = filteredBooks.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div className="kk-panel">
      <div className="kk-panel-header">
        <h3>Kitaplar ({filteredBooks.length})</h3>
      </div>

      {loading ? (
        <BookListSkeleton />
      ) : filteredBooks.length === 0 ? (
        <div className="kk-empty">
          <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 52, height: 52, borderRadius: 15, background: "rgba(148,163,184,0.14)", color: "#64748b", marginBottom: 12 }}>
            <BookOpen size={24} strokeWidth={2} aria-hidden />
          </div>
          <div>Henüz kitap bulunmuyor</div>
        </div>
      ) : (
        <div style={{ flex: 1, overflowY: "auto" }}>
          {pagedBooks.map((book) => (
            <div
              key={book.id}
              role="button"
              tabIndex={0}
              className={`kk-book-item${selectedBook?.id === book.id ? " is-selected" : ""}`}
              onClick={() => onSelectBook(book)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectBook(book);
                }
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 10 }}>
                <BookCover src={book.kapak_url} alt={book.ad} size="sm" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="kk-book-title">{book.ad}</div>
                  <div className="kk-book-meta">
                    {book.ders_ad} · {book.sinif_seviyeleri_ad || book.sinif_seviyesi_ad}
                  </div>
                </div>
                <span className={`badge ${getBookTypeBadgeClass(book.book_type_renk)}`} style={{ fontSize: 11, flexShrink: 0 }}>
                  {book.book_type_display}
                </span>
                {book.icerik_tamamlandi_mi && <BookContentCompleteBadge />}
              </div>
              <div className="kk-book-stats">
                {book.yayin_yili && <span className="kk-meta-text">{book.yayin_yili}</span>}
                {book.zorluk_display && (
                  <span className="kk-stat-pill is-warn">{book.zorluk_display}</span>
                )}
                <span className="kk-meta-text">{book.unit_count} ünite</span>
                <span className="kk-meta-sep" aria-hidden>·</span>
                <span className="kk-meta-text">{book.topic_count} konu</span>
                <span className="kk-meta-sep" aria-hidden>·</span>
                <span className="kk-meta-text">{book.content_count} içerik</span>
                <span className="kk-meta-sep" aria-hidden>·</span>
                <span className="kk-meta-strong">{(book.total_question_count ?? 0).toLocaleString("tr-TR")} soru</span>
                {book.created_by_ad && (
                  <>
                    <span className="kk-meta-sep" aria-hidden>·</span>
                    <span
                      className="kk-meta-text"
                      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                      title={
                        book.created_at
                          ? `Ekleyen: ${book.created_by_ad} (${new Date(book.created_at).toLocaleDateString("tr-TR")})`
                          : `Ekleyen: ${book.created_by_ad}`
                      }
                    >
                      <User size={11} strokeWidth={2.2} aria-hidden />
                      {book.created_by_ad}
                    </span>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && totalPages > 1 && (
        <div className="kk-pager">
          <button
            type="button"
            className="kk-pager-btn"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={currentPage <= 1}
            aria-label="Önceki sayfa"
          >
            <ChevronLeft size={14} strokeWidth={2.2} />
          </button>
          <span className="kk-pager-meta">
            {currentPage} / {totalPages}
          </span>
          <button
            type="button"
            className="kk-pager-btn"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages}
            aria-label="Sonraki sayfa"
          >
            <ChevronRight size={14} strokeWidth={2.2} />
          </button>
        </div>
      )}
    </div>
  );
}
