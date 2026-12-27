"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useResources } from "./hooks/useResources";
import { BookList } from "./components/BookList";
import { KaynaklarOverlays } from "./components/KaynaklarOverlays";
import TopluKitapEkleModal from "./components/TopluKitapEkleModal";
import KaynakExportModal from "./components/KaynakExportModal";
import { useKaynakPath } from "@/components/kaynak/KaynakPathProvider";
import PortalSelect from "@/components/ui/PortalSelect";
import type { ResourceBook } from "./types";
import "../admin-odev-tokens.css";
import "./kaynaklar.css";
import "../../../coach/odev/kaynaklar/kaynaklar-coach.css";

function getBookTypeBadgeClass(renk?: string): string {
  const map: Record<string, string> = {
    primary: "badge-primary",
    success: "badge-success",
    warning: "badge-warning",
    danger: "badge-danger",
    info: "badge-info",
    secondary: "badge-secondary",
  };
  return map[renk || ""] || "badge-secondary";
}

export default function KaynaklarPage() {
  const r = useResources();
  const router = useRouter();
  const { kaynakHref, isCoachMode } = useKaynakPath();
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const yayinYillari = Array.from(
    new Set(r.books.map((b) => b.yayin_yili).filter(Boolean) as number[])
  ).sort((a, b) => b - a);

  const totalUnits = r.books.reduce((s, b) => s + (b.unit_count || 0), 0);
  const totalTopics = r.books.reduce((s, b) => s + (b.topic_count || 0), 0);
  const totalContents = r.books.reduce((s, b) => s + (b.content_count || 0), 0);

  const openBook = (book: ResourceBook) => {
    router.push(kaynakHref(String(book.id)));
  };

  const content = (
    <div className="kk-page">
      <section className="kk-hero">
        <div className="kk-hero-deco" style={{ top: -40, right: -40, width: 200, height: 200 }} />
        <div className="kk-hero-deco" style={{ bottom: -20, right: 100, width: 120, height: 120 }} />

        <div className="kk-hero-inner">
          <div>
            <h1>Eğitim Kaynakları</h1>
            <p>Şube bazlı kitap, ünite, konu ve içerik yönetimi</p>
          </div>
          <div className="kk-hero-actions">
            <button type="button" className="kk-btn kk-btn-ghost" onClick={() => setExportOpen(true)}>
              Dışa Aktar
            </button>
            <button type="button" className="kk-btn kk-btn-ghost" onClick={() => setBulkImportOpen(true)}>
              Excel Yükle
            </button>
            {!isCoachMode && (
              <button type="button" className="kk-btn kk-btn-ghost" onClick={() => r.setBookTypeModalOpen(true)}>
                Kitap Türleri
              </button>
            )}
            <button type="button" className="kk-btn kk-btn-primary" onClick={() => r.openBookDrawer("create")}>
              + Yeni Kitap
            </button>
          </div>
        </div>

        <div className="kk-stats">
          <div className="kk-stat"><strong>{r.books.length}</strong><span>Kitap</span></div>
          <div className="kk-stat"><strong>{totalUnits}</strong><span>Ünite</span></div>
          <div className="kk-stat"><strong>{totalTopics}</strong><span>Konu</span></div>
          <div className="kk-stat"><strong>{totalContents}</strong><span>İçerik</span></div>
        </div>
      </section>

      <section className="kk-filters">
        <input
          type="text"
          className="kk-input kk-search"
          aria-label="Kitap adı, kodu, yayınevi veya yazar ara"
          placeholder="Kitap adı, kodu veya yayınevi ara..."
          value={r.searchTerm}
          onChange={(e) => r.setSearchTerm(e.target.value)}
        />
        <PortalSelect
          className="kk-select-slot"
          value={r.filterDers}
          ariaLabel="Ders filtresi"
          onChange={r.setFilterDers}
          options={[
            { value: "", label: "Tüm Dersler" },
            ...r.dersler.map((d) => ({ value: String(d.id), label: d.ad })),
          ]}
        />
        <PortalSelect
          className="kk-select-slot"
          value={r.filterSinif}
          ariaLabel="Sınıf filtresi"
          onChange={r.setFilterSinif}
          options={[
            { value: "", label: "Tüm Sınıflar" },
            ...r.sinifSeviyeleri.map((s) => ({ value: String(s.id), label: s.ad })),
          ]}
        />
        <PortalSelect
          className="kk-select-slot"
          value={r.filterBookType}
          ariaLabel="Kitap türü filtresi"
          onChange={r.setFilterBookType}
          options={[
            { value: "", label: "Tüm Türler" },
            ...r.bookTypes.map((bt) => ({ value: String(bt.id), label: bt.ad })),
          ]}
        />
        <PortalSelect
          className="kk-select-slot"
          value={r.filterPublisher}
          ariaLabel="Yayınevi filtresi"
          onChange={r.setFilterPublisher}
          options={[
            { value: "", label: "Tüm Yayın Evleri" },
            ...r.publishers.map((p) => ({ value: String(p.id), label: p.ad })),
          ]}
        />
        <PortalSelect
          className="kk-select-slot"
          value={r.filterYayinYili}
          ariaLabel="Yayın yılı filtresi"
          onChange={r.setFilterYayinYili}
          options={[
            { value: "", label: "Tüm Yıllar" },
            ...yayinYillari.map((y) => ({ value: String(y), label: String(y) })),
          ]}
        />
        <PortalSelect
          className="kk-select-slot"
          value={r.filterIcerikTamamlandi}
          ariaLabel="İçerik durumu filtresi"
          onChange={r.setFilterIcerikTamamlandi}
          options={[
            { value: "", label: "Tüm Durumlar" },
            { value: "true", label: "İçerik Tamamlanan" },
            { value: "false", label: "İçerik Eksik" },
          ]}
        />
        {(r.searchTerm || r.filterDers || r.filterSinif || r.filterBookType || r.filterYayinYili || r.filterPublisher || r.filterIcerikTamamlandi) && (
          <button
            type="button"
            className="kk-btn kk-btn-clear"
            onClick={() => {
              r.setSearchTerm("");
              r.setFilterDers("");
              r.setFilterSinif("");
              r.setFilterBookType("");
              r.setFilterYayinYili("");
              r.setFilterPublisher("");
              r.setFilterIcerikTamamlandi("");
            }}
          >
            Temizle
          </button>
        )}
      </section>

      {r.error ? (
        <div className="kk-error" style={{ padding: 20, textAlign: "center" }}>
          {r.error}
          <button type="button" className="kk-btn kk-btn-primary" style={{ marginLeft: 12 }} onClick={r.fetchBooks}>
            Tekrar Dene
          </button>
        </div>
      ) : (
        <div className="kk-grid">
          <BookList
            filteredBooks={r.filteredBooks}
            selectedBook={null}
            loading={r.loading}
            onSelectBook={openBook}
            getBookTypeBadgeClass={getBookTypeBadgeClass}
          />
        </div>
      )}

      <KaynaklarOverlays r={r} showBookTypeModal={!isCoachMode} />

      <TopluKitapEkleModal
        open={bulkImportOpen}
        onClose={() => setBulkImportOpen(false)}
        onComplete={() => r.fetchBooks()}
      />

      <KaynakExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        filters={{
          ders: r.filterDers || undefined,
          sinif_seviyesi: r.filterSinif || undefined,
          book_type: r.filterBookType || undefined,
          yayin_yili: r.filterYayinYili || undefined,
          publisher: r.filterPublisher || undefined,
          icerik_tamamlandi: r.filterIcerikTamamlandi || undefined,
          search: r.searchTerm || undefined,
        }}
      />
    </div>
  );

  if (isCoachMode) return content;

  return <div className="coach-kaynak-page admin-odev-scope">{content}</div>;
}
