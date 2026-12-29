"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BarChart3,
  BookCheck,
  BookOpen,
  BookX,
  ChevronLeft,
  ChevronRight,
  Clock,
  HelpCircle,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import { useKaynakPath } from "@/components/kaynak/KaynakPathProvider";
import PortalSelect from "@/components/ui/PortalSelect";
import {
  fetchStudentResourceList,
  fetchDersler,
  fetchAvailableResources,
  bulkAssignResources,
  type StudentWithResources,
  type StudentResourceKPI,
  type Ders,
  type AvailableResource,
} from "@/lib/resources-api";
import { BookCover } from "@/components/resources/BookCover";
import { useToast, ToastBanner } from "./Toast";
import "./kaynak-havuzu.css";

type FilterType = "all" | "with_resources" | "without_resources" | "with_overdue" | "with_incomplete";

function getPhotoUrl(path?: string | null): string | undefined {
  if (!path) return undefined;
  return path;
}

function StudentAvatar({
  src,
  ad,
  soyad,
  size = 38,
}: {
  src?: string | null;
  ad: string;
  soyad: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const url = getPhotoUrl(src);
  const initials = `${ad.charAt(0)}${soyad.charAt(0)}`.toUpperCase();

  return (
    <div
      className="kh-avatar"
      style={{ width: size, height: size }}
    >
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={`${ad} ${soyad}`}
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}

export default function StudentResourcePoolPage() {
  const { havuzHref } = useKaynakPath();
  const { toast, showToast } = useToast();

  // Data state
  const [students, setStudents] = useState<StudentWithResources[]>([]);
  const [kpi, setKpi] = useState<StudentResourceKPI | null>(null);
  const [loading, setLoading] = useState(true);

  // Filters
  const [activeFilter, setActiveFilter] = useState<FilterType>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"name" | "progress" | "resources" | "risk">("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");

  // Pagination
  const PAGE_SIZE = 25;
  const [page, setPage] = useState(1);

  // Bulk assign modal
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkDersler, setBulkDersler] = useState<Ders[]>([]);
  const [bulkLessonId, setBulkLessonId] = useState<string>("");
  const [bulkAvailable, setBulkAvailable] = useState<AvailableResource[]>([]);
  const [bulkAvailableLoading, setBulkAvailableLoading] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSelectedBooks, setBulkSelectedBooks] = useState<number[]>([]);
  const [bulkOwnership, setBulkOwnership] = useState("TO_PURCHASE");
  const [bulkDueDate, setBulkDueDate] = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchStudentResourceList();
      if (result.success && result.data) {
        setStudents(result.data);
        if (result.kpi) setKpi(result.kpi);
      }
    } catch (error) {
      console.error("Error fetching student list:", error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!bulkModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBulkModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bulkModalOpen]);

  // Filter students
  const filteredStudents = students.filter((s) => {
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      if (!`${s.ad} ${s.soyad} ${s.ogrenci_no}`.toLowerCase().includes(query)) {
        return false;
      }
    }
    switch (activeFilter) {
      case "with_resources":
        return s.has_resources;
      case "without_resources":
        return !s.has_resources;
      case "with_overdue":
        return s.overdue > 0;
      case "with_incomplete":
        return s.has_resources && s.completed < s.total_resources;
      default:
        return true;
    }
  });

  // Sort students
  const sortedStudents = [...filteredStudents].sort((a, b) => {
    let comparison = 0;
    switch (sortBy) {
      case "name":
        comparison = `${a.ad} ${a.soyad}`.localeCompare(`${b.ad} ${b.soyad}`, "tr");
        break;
      case "progress":
        comparison = a.avg_progress - b.avg_progress;
        break;
      case "resources":
        comparison = a.total_resources - b.total_resources;
        break;
      case "risk":
        comparison = a.risk_score - b.risk_score;
        break;
    }
    return sortOrder === "desc" ? -comparison : comparison;
  });

  const totalPages = Math.max(1, Math.ceil(sortedStudents.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedStudents = sortedStudents.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, activeFilter, sortBy, sortOrder]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = pagedStudents.length > 0 && pagedStudents.every((s) => selectedIds.has(s.id));
  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        pagedStudents.forEach((s) => next.delete(s.id));
      } else {
        pagedStudents.forEach((s) => next.add(s.id));
      }
      return next;
    });
  };

  const openBulkModal = async () => {
    setBulkModalOpen(true);
    setBulkLessonId("");
    setBulkAvailable([]);
    setBulkError(null);
    setBulkSelectedBooks([]);
    setBulkOwnership("TO_PURCHASE");
    setBulkDueDate("");
    if (bulkDersler.length === 0) {
      const res = await fetchDersler();
      if (res.success && res.data) setBulkDersler(res.data);
      else setBulkError("Ders listesi yüklenemedi.");
    }
  };

  const handleBulkLessonChange = async (lessonId: string) => {
    setBulkLessonId(lessonId);
    setBulkSelectedBooks([]);
    setBulkError(null);
    if (!lessonId) {
      setBulkAvailable([]);
      return;
    }
    setBulkAvailableLoading(true);
    try {
      const res = await fetchAvailableResources({
        lesson_ids: parseInt(lessonId, 10),
        student_ids: Array.from(selectedIds),
      });
      if (res.success && res.data) {
        setBulkAvailable(res.data);
      } else {
        setBulkAvailable([]);
        setBulkError("Uygun kaynaklar yüklenemedi.");
      }
    } catch {
      setBulkAvailable([]);
      setBulkError("Kaynaklar alınırken bağlantı hatası oluştu.");
    }
    setBulkAvailableLoading(false);
  };

  const handleBulkAssign = async () => {
    if (bulkSelectedBooks.length === 0 || selectedIds.size === 0) return;
    setBulkLoading(true);
    setBulkError(null);
    try {
      const result = await bulkAssignResources({
        student_ids: Array.from(selectedIds),
        resource_book_ids: bulkSelectedBooks,
        ownership_type: bulkOwnership,
        due_date: bulkDueDate || null,
      });
      if (result.success) {
        const created = result.data?.created ?? 0;
        const skipped = result.data?.skipped ?? 0;
        const errorCount = result.data?.errors?.length ?? 0;
        let msg = `${created} atama oluşturuldu`;
        if (skipped) msg += ` · ${skipped} zaten mevcuttu, atlandı`;
        if (errorCount) msg += ` · ${errorCount} hata`;
        showToast(msg, errorCount ? "error" : "success");
        setBulkModalOpen(false);
        setSelectedIds(new Set());
        fetchData();
      } else {
        const errMsg = typeof result.error === "string" ? result.error : JSON.stringify(result.error);
        setBulkError(errMsg);
        showToast(errMsg, "error");
      }
    } catch {
      setBulkError("Toplu atama sırasında hata oluştu.");
      showToast("Toplu atama sırasında hata oluştu", "error");
    }
    setBulkLoading(false);
  };

  const getRiskClass = (risk: number) => {
    if (risk >= 60) return "is-high";
    if (risk >= 30) return "is-med";
    if (risk > 0) return "is-low";
    return "is-good";
  };

  return (
    <div className="kh-page">
      {/* Header */}
      <div className="kh-header">
        <div className="kh-header-left">
          <div className="kh-header-icon" aria-hidden>
            <BookOpen size={20} strokeWidth={2} />
          </div>
          <div>
            <h1 className="kh-title">Kitap Atamaları</h1>
            <p className="kh-subtitle">Öğrencilerin kaynak havuzlarını ve ilerleme durumlarını yönetin</p>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      {kpi && (
        <div className="kh-kpi-grid">
          <button
            type="button"
            className={`kh-kpi-card${activeFilter === "all" ? " is-active" : ""}`}
            onClick={() => setActiveFilter("all")}
          >
            <span className="kh-kpi-icon is-brand" aria-hidden><Users size={18} /></span>
            <span className="kh-kpi-body">
              <span className="kh-kpi-label">Toplam Öğrenci</span>
              <span className="kh-kpi-value">{kpi.total_students}</span>
            </span>
          </button>

          <button
            type="button"
            className={`kh-kpi-card${activeFilter === "with_resources" ? " is-active" : ""}`}
            onClick={() => setActiveFilter("with_resources")}
          >
            <span className="kh-kpi-icon is-success" aria-hidden><BookCheck size={18} /></span>
            <span className="kh-kpi-body">
              <span className="kh-kpi-label">Atanmış</span>
              <span className="kh-kpi-value">{kpi.with_resources}</span>
            </span>
          </button>

          <button
            type="button"
            className={`kh-kpi-card${activeFilter === "without_resources" ? " is-active" : ""}`}
            onClick={() => setActiveFilter("without_resources")}
          >
            <span className="kh-kpi-icon is-warning" aria-hidden><BookX size={18} /></span>
            <span className="kh-kpi-body">
              <span className="kh-kpi-label">Atanmamış</span>
              <span className="kh-kpi-value">{kpi.without_resources}</span>
            </span>
          </button>

          <button
            type="button"
            className={`kh-kpi-card${activeFilter === "with_incomplete" ? " is-active" : ""}`}
            onClick={() => setActiveFilter("with_incomplete")}
          >
            <span className="kh-kpi-icon is-info" aria-hidden><Clock size={18} /></span>
            <span className="kh-kpi-body">
              <span className="kh-kpi-label">Tamamlanmamış</span>
              <span className="kh-kpi-value">{kpi.with_incomplete}</span>
            </span>
          </button>

          <button
            type="button"
            className={`kh-kpi-card${activeFilter === "with_overdue" ? " is-active" : ""}`}
            onClick={() => setActiveFilter("with_overdue")}
          >
            <span className="kh-kpi-icon is-danger" aria-hidden><AlertTriangle size={18} /></span>
            <span className="kh-kpi-body">
              <span className="kh-kpi-label">Geciken</span>
              <span className="kh-kpi-value">{kpi.with_overdue}</span>
            </span>
          </button>

          <div className="kh-kpi-card is-static">
            <span className="kh-kpi-icon is-brand" aria-hidden><BarChart3 size={18} /></span>
            <span className="kh-kpi-body">
              <span className="kh-kpi-label">Ort. İlerleme</span>
              <span className="kh-kpi-value">%{kpi.avg_completion}</span>
            </span>
          </div>
        </div>
      )}

      {/* Filters & Search */}
      <div className="kh-toolbar">
        <div className="kh-search-wrap">
          <Search size={15} className="kh-search-icon" aria-hidden />
          <input
            type="text"
            className="kh-search-input"
            placeholder="Öğrenci ara..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="kh-sort-wrap">
          <span className="kh-sort-label">Sırala:</span>
          <PortalSelect
            size="sm"
            align="right"
            ariaLabel="Sıralama ölçütü"
            value={sortBy}
            onChange={(val) => setSortBy(val as typeof sortBy)}
            options={[
              { value: 'name', label: 'İsim' },
              { value: 'progress', label: 'İlerleme' },
              { value: 'resources', label: 'Kaynak Sayısı' },
              { value: 'risk', label: 'Risk Skoru' },
            ]}
          />
          <button
            type="button"
            className="kh-sort-dir"
            onClick={() => setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
            title={sortOrder === "asc" ? "Artan sırala" : "Azalan sırala"}
            aria-label="Sıralama yönünü değiştir"
          >
            {sortOrder === "asc" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
          </button>
        </div>

        <div className="kh-count-text">
          {sortedStudents.length === 0
            ? "0 öğrenci"
            : `${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(currentPage * PAGE_SIZE, sortedStudents.length)} / ${sortedStudents.length} öğrenci`}
        </div>
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="kh-bulk-bar">
          <span className="kh-bulk-count">{selectedIds.size} öğrenci seçili</span>
          <button type="button" className="kh-btn-primary" onClick={openBulkModal}>
            <Plus size={14} /> Toplu Kaynak Ata
          </button>
          <button type="button" className="kh-btn-ghost" onClick={() => setSelectedIds(new Set())}>
            Seçimi Temizle
          </button>
        </div>
      )}

      {/* Student List */}
      <div className="kh-card">
        {loading ? (
          <PageLoadingCard variant="inline" label="Öğrenci kaynakları yükleniyor…" />
        ) : sortedStudents.length === 0 ? (
          <div className="kh-empty">Öğrenci bulunamadı</div>
        ) : (
          <>
            <div className="kh-list-desktop kh-table-wrap">
              <table className="kh-table">
                <thead>
                  <tr>
                    <th style={{ width: 42 }}>
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        title="Bu sayfadaki tüm öğrencileri seç"
                        aria-label="Tüm öğrencileri seç"
                      />
                    </th>
                    <th className="is-left">Öğrenci</th>
                    <th>Toplam</th>
                    <th title="Öğrencinin bitirdiği kaynak sayısı">Tamamlanan</th>
                    <th title="Devam eden / henüz başlanmamış aktif kaynaklar">Devam / Atalı</th>
                    <th>Geciken</th>
                    <th>İlerleme</th>
                    <th title="Geciken her kaynak +20 puan; ortalama ilerleme %30 altındaysa +20 puan">
                      <span className="kh-th-help">
                        Risk <HelpCircle size={12} />
                      </span>
                    </th>
                    <th>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedStudents.map((student) => {
                    const activeAssigned = student.assigned ?? Math.max(0, student.total_resources - student.completed - student.in_progress - student.overdue);
                    const pctClass = student.avg_progress === 100 ? "is-done" : student.avg_progress >= 50 ? "is-mid" : "is-low";
                    return (
                      <tr
                        key={student.id}
                        className={selectedIds.has(student.id) ? "is-selected" : undefined}
                      >
                        <td className="is-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(student.id)}
                            onChange={() => toggleSelect(student.id)}
                            aria-label={`${student.ad} ${student.soyad} seç`}
                          />
                        </td>
                        <td>
                          <div className="kh-student-cell">
                            <StudentAvatar src={student.profil_foto} ad={student.ad} soyad={student.soyad} />
                            <div>
                              <div className="kh-student-name">{student.ad} {student.soyad}</div>
                              {student.ogrenci_no && (
                                <div className="kh-student-sub">{student.ogrenci_no}</div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="is-center">
                          <span className={`kh-pill ${student.total_resources > 0 ? "is-brand" : "is-muted"}`}>
                            {student.total_resources}
                          </span>
                        </td>
                        <td className="is-center">
                          <span className={`kh-pill ${student.completed > 0 ? "is-success" : "is-muted"}`}>
                            {student.completed}
                          </span>
                        </td>
                        <td className="is-center">
                          <span className="kh-pill is-warning" title={`Devam eden: ${student.in_progress} · Atalı (başlanmamış): ${activeAssigned}`}>
                            {student.in_progress + activeAssigned}
                          </span>
                        </td>
                        <td className="is-center">
                          {student.overdue > 0 ? (
                            <span className="kh-pill is-danger">
                              <AlertTriangle size={12} /> {student.overdue}
                            </span>
                          ) : (
                            <span className="kh-dash">—</span>
                          )}
                        </td>
                        <td className="is-center">
                          <div className="kh-progress">
                            <div className="kh-progress-track">
                              <div
                                className={`kh-progress-fill ${pctClass}`}
                                style={{ width: `${Math.min(100, Math.max(0, student.avg_progress))}%` }}
                              />
                            </div>
                            <span className="kh-progress-val">%{student.avg_progress}</span>
                          </div>
                        </td>
                        <td className="is-center">
                          {student.has_resources ? (
                            <span
                              className={`kh-risk ${getRiskClass(student.risk_score)}`}
                              title="Her geciken kaynak +20, ortalama ilerleme %30 altındaysa +20 puan"
                            >
                              {student.risk_score === 0 ? "İyi" : student.risk_score}
                            </span>
                          ) : (
                            <span className="kh-dash">—</span>
                          )}
                        </td>
                        <td className="is-center">
                          <Link href={havuzHref(String(student.id))} className="kh-detail-btn">
                            Detay <ArrowRight size={13} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="kh-list-mobile">
              {pagedStudents.map((student) => (
                <Link
                  key={student.id}
                  href={havuzHref(String(student.id))}
                  className="kh-mobile-card"
                >
                  <div className="kh-mobile-card-top">
                    <StudentAvatar src={student.profil_foto} ad={student.ad} soyad={student.soyad} size={42} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="kh-student-name">{student.ad} {student.soyad}</div>
                      {student.ogrenci_no && <div className="kh-student-sub">{student.ogrenci_no}</div>}
                    </div>
                    <ChevronRight size={18} className="kh-dash" />
                  </div>
                  <div className="kh-mobile-card-meta">
                    <span className="kh-pill is-brand">{student.total_resources} kaynak</span>
                    <span className="kh-pill is-success">{student.completed} tamam</span>
                    {student.overdue > 0 && (
                      <span className="kh-pill is-danger">
                        <AlertTriangle size={11} /> {student.overdue} geciken
                      </span>
                    )}
                    <span className="kh-pill is-muted">%{student.avg_progress}</span>
                    {student.has_resources && (
                      <span className={`kh-risk ${getRiskClass(student.risk_score)}`}>
                        {student.risk_score === 0 ? "İyi" : `Risk ${student.risk_score}`}
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}

        {totalPages > 1 && (
          <div className="kh-pager">
            <button
              type="button"
              className="kh-btn-ghost"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1}
            >
              <ChevronLeft size={14} /> Önceki
            </button>
            <span className="kh-pager-info">
              Sayfa {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              className="kh-btn-ghost"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage >= totalPages}
            >
              Sonraki <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Bulk Assign Modal */}
      {bulkModalOpen && (
        <div
          className="kh-modal-shell"
          role="dialog"
          aria-modal="true"
          aria-label="Toplu Kaynak Ata"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBulkModalOpen(false);
          }}
        >
          <div className="kh-modal is-md">
            <div className="kh-modal-head">
              <div className="kh-modal-head-left">
                <span className="kh-modal-icon" aria-hidden><BookOpen size={18} /></span>
                <div>
                  <h3>Toplu Kaynak Ata</h3>
                  <p>{selectedIds.size} öğrenciye aynı anda kaynak atayın</p>
                </div>
              </div>
              <button
                type="button"
                className="kh-modal-close"
                onClick={() => setBulkModalOpen(false)}
                aria-label="Kapat"
              >
                <X size={16} />
              </button>
            </div>

            <div className="kh-modal-body">
              {bulkError && <div className="kh-modal-error">{bulkError}</div>}

              <div className="kh-field">
                <label className="kh-label">Ders</label>
                <PortalSelect
                  fullWidth
                  ariaLabel="Ders"
                  value={bulkLessonId}
                  onChange={(val) => handleBulkLessonChange(val)}
                  placeholder="Ders seçin…"
                  options={[
                    { value: '', label: 'Ders seçin…' },
                    ...bulkDersler.map((d) => ({ value: String(d.id), label: d.ad })),
                  ]}
                />
              </div>

              {!bulkLessonId ? (
                <div className="kh-modal-empty">Kaynakları görmek için önce bir ders seçin.</div>
              ) : bulkAvailableLoading ? (
                <div className="kh-modal-empty">Kaynaklar yükleniyor…</div>
              ) : bulkAvailable.length === 0 ? (
                <div className="kh-modal-empty">Bu ders için uygun kaynak bulunamadı.</div>
              ) : (
                <>
                  <p className="kh-modal-note">
                    {bulkAvailable.length} kaynak mevcut · Seçili: <strong>{bulkSelectedBooks.length}</strong> · Zaten atanmış eşleşmeler otomatik atlanır.
                  </p>
                  <div className="kh-book-pick-list">
                    {bulkAvailable.map((resource) => {
                      const checked = bulkSelectedBooks.includes(resource.id);
                      return (
                        <label
                          key={resource.id}
                          className={`kh-book-pick-item${checked ? " is-selected" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setBulkSelectedBooks((prev) =>
                                prev.includes(resource.id)
                                  ? prev.filter((id) => id !== resource.id)
                                  : [...prev, resource.id],
                              );
                            }}
                          />
                          <BookCover src={resource.kapak_url} alt={resource.ad} size="sm" zoomable={false} />
                          <div className="kh-book-pick-info">
                            <div className="kh-book-pick-title">
                              <span>{resource.ad}</span>
                              {resource.book_type && (
                                <span className="kh-pill is-brand">{resource.book_type}</span>
                              )}
                            </div>
                            <div className="kh-student-sub">
                              {resource.yayinevi || "Yayınevi belirtilmemiş"}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  <div className="kh-form-row">
                    <div className="kh-field">
                      <label className="kh-label">Sahiplik Durumu</label>
                      <PortalSelect
                        fullWidth
                        ariaLabel="Sahiplik Durumu"
                        value={bulkOwnership}
                        onChange={(val) => setBulkOwnership(val)}
                        options={[
                          { value: 'STUDENT_OWNED', label: 'Öğrencide Var' },
                          { value: 'TO_PURCHASE', label: 'Satın Alınacak' },
                          { value: 'INSTITUTION_PROVIDED', label: 'Kurum Verecek' },
                        ]}
                      />
                    </div>
                    <div className="kh-field">
                      <label className="kh-label">Son Tarih (Opsiyonel)</label>
                      <input
                        type="date"
                        className="kh-search-input is-plain"
                        value={bulkDueDate}
                        onChange={(e) => setBulkDueDate(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="kh-modal-foot">
              <button type="button" className="kh-btn-ghost" onClick={() => setBulkModalOpen(false)}>
                İptal
              </button>
              <button
                type="button"
                className="kh-btn-primary"
                onClick={handleBulkAssign}
                disabled={bulkSelectedBooks.length === 0 || bulkLoading}
              >
                {bulkLoading
                  ? "Atanıyor…"
                  : `${bulkSelectedBooks.length} kaynağı ${selectedIds.size} öğrenciye ata`}
              </button>
            </div>
          </div>
        </div>
      )}

      <ToastBanner toast={toast} />
    </div>
  );
}
